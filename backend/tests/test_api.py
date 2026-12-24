import pytest
from sqlalchemy.exc import OperationalError

from app import database


pytestmark = pytest.mark.anyio


async def test_postgis_is_available(client):
    response = await client.get("/api/v1/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "postgis": "ok"}


async def test_unavailable_database(client, monkeypatch):
    def unavailable():
        raise OperationalError("SELECT ...", {}, Exception("private details"))

    monkeypatch.setattr(database, "check_postgis", unavailable)
    response = await client.get("/api/v1/health")
    assert response.status_code == 503
    assert response.json() == {"status": "unavailable", "postgis": "unavailable"}


async def test_openapi(client):
    assert (await client.get("/docs")).status_code == 200
    paths = (await client.get("/openapi.json")).json()["paths"]
    responses = paths["/api/v1/health"]["get"]["responses"]
    assert {"200", "503"} <= responses.keys()


async def test_cors(client):
    for origin in [*database.settings.cors_origins, "https://outside.invalid"]:
        response = await client.options(
            "/api/v1/health",
            headers={"Origin": origin, "Access-Control-Request-Method": "GET"},
        )
        if origin in database.settings.cors_origins:
            assert response.headers["access-control-allow-origin"] == origin
        else:
            assert "access-control-allow-origin" not in response.headers


async def test_tile_limits(client):
    for path in ("buildings/13/8192/0", "roads/10/20/-1", "private/9/1/2", "pois/23/1/2"):
        assert (await client.get(f"/api/v1/tiles/{path}.pbf")).status_code == 422
    assert (await client.get("/api/v1/tiles/buildings/5/1/1.pbf")).status_code == 204


@pytest.mark.skipif(not database.settings.building_centers, reason="Cloud overview cache only")
async def test_cloud_building_overviews_count_each_footprint_once():
    from sqlalchemy import text

    with database.engine.connect() as conn:
        expected = conn.scalar(text("SELECT kept_count FROM catalog.imports WHERE layer='buildings'"))
        rows = conn.execute(text("""
            SELECT z, sum(cluster_count) FROM display.building_cells GROUP BY z
        """))
        assert dict(rows.all()) == {z: expected for z in (5, 6, 7)}


async def test_tile_response(client, monkeypatch):
    from app import tiles

    monkeypatch.setattr(tiles, "render_tile", lambda *args: b"test-tile")
    response = await client.get("/api/v1/tiles/roads/10/833/521.pbf")
    assert response.headers["content-type"] == tiles.MVT
    assert response.content == b"test-tile"


@pytest.mark.parametrize("layer,xyz", [
    ("provinces", "6/52/32"),
    ("landuse", "14/13512/8026"),
    ("roads", "14/13510/8247"),
    ("pois", "14/13508/8250"),
    ("buildings", "14/13168/8194"),
    ("fire_events", "14/13415/8302"),
])
async def test_snapshot_tile(client, layer, xyz):
    """Check a populated tile per layer when the local dataset is installed."""
    from sqlalchemy import text

    with database.engine.connect() as conn:
        if not conn.scalar(text("SELECT to_regclass('catalog.imports')")):
            pytest.skip("Data migrations have not been applied")
        if not conn.scalar(text("SELECT 1 FROM catalog.imports WHERE layer=:layer"), {"layer": layer}):
            pytest.skip(f"{layer} has not been imported")

    response = await client.get(f"/api/v1/tiles/{layer}/{xyz}.pbf")
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/vnd.mapbox-vector-tile"
    assert layer.encode() in response.content


@pytest.mark.parametrize("layer,detail_zoom", [
    ("landuse", 5), ("roads", 10), ("pois", 13), ("buildings", 13), ("fire_events", 9),
])
async def test_regional_overview_and_detail(client, layer, detail_zoom):
    from sqlalchemy import text

    with database.engine.connect() as conn:
        if not conn.scalar(text("SELECT to_regclass('catalog.imports')")):
            pytest.skip("Data migrations have not been applied")
    info = next(row for row in (await client.get("/api/v1/layers")).json() if row["layer"] == layer)
    if not info["available"]:
        pytest.skip(f"{layer} has not been imported")
    assert info["min_zoom"] == 5 and info["detail_zoom"] == detail_zoom
    overview = await client.get(f"/api/v1/tiles/{layer}/6/52/32.pbf")
    assert overview.status_code == 200 and layer.encode() in overview.content
    if layer == "landuse":
        assert b"fclass" in overview.content and b"forest" in overview.content
    assert (b"cluster_count" in overview.content) == (layer in {"buildings", "fire_events"})
    assert (await client.get(f"/api/v1/tiles/{layer}/4/13/8.pbf")).status_code == 204
    if layer in {"buildings", "fire_events"}:
        xyz = "13/6703/4171" if layer == "buildings" else "9/418/255"
        detail = await client.get(f"/api/v1/tiles/{layer}/{xyz}.pbf")
        assert detail.status_code == 200 and b"cluster_count" not in detail.content


@pytest.mark.filterwarnings("ignore::rasterio.errors.NotGeoreferencedWarning")
async def test_cover_tiles_and_palette(client, tmp_path, monkeypatch):
    import numpy as np
    import rasterio
    from rasterio.io import MemoryFile
    from rasterio.transform import from_origin

    from app import cover_tiles

    path = tmp_path / "fixture.tif"
    monkeypatch.setattr(cover_tiles, "COG", path)
    base = "/api/v1/tiles/landcover/"
    assert not (await client.get("/api/v1/landcover")).json()["available"]
    assert (await client.get(base + "14/8192/8192.png")).status_code == 503
    for xyz in ["4/2/2", "15/0/0", "5/32/0", "5/0/-1"]:
        assert (await client.get(base + xyz + ".png")).status_code == 422

    # Top-left quadrant of the tile immediately southeast of (0, 0).
    resolution = 2 * cover_tiles.HALF_WORLD / (1 << 14) / 256
    with rasterio.open(path, "w", driver="GTiff", crs="EPSG:3857", dtype="uint8",
                       width=128, height=128, count=1, nodata=0,
                       transform=from_origin(0, 0, resolution, resolution)) as ds:
        codes = np.full((128, 128), 2, dtype=np.uint8)
        codes[4:20, 8:16] = 11
        ds.write(codes, 1)
    info = (await client.get("/api/v1/landcover")).json()
    assert info["available"]
    assert set(map(int, info["colors"])) == set(range(1, 15))
    for x in (8192, 8193):
        response = await client.get(base + f"14/{x}/8192.png")
        assert response.headers["content-type"] == "image/png"
        with MemoryFile(response.content) as file, file.open() as png:
            assert png.colormap(1)[0][3] == 0
            for key, color in info["colors"].items():
                assert png.colormap(1)[int(key)] == (*bytes.fromhex(color[1:]), 255)
            expected = np.zeros((256, 256), dtype=np.uint8)
            if x == 8192:
                expected[:128, :128] = codes
            np.testing.assert_array_equal(png.read(1), expected)
