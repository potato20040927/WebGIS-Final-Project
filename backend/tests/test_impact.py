from decimal import Decimal, ROUND_HALF_UP

import pytest
from fastapi import HTTPException
from sqlalchemy import text

from app import database, impact
from app.impact import Rates, idr, land_loss

URL = "/api/v1/analysis/impact"
SAMPLE = {"type": "Polygon", "coordinates": [[
    [114.584, -3.33], [114.586, -3.33], [114.586, -3.328],
    [114.584, -3.328], [114.584, -3.33],
]]}
pytestmark = pytest.mark.anyio


@pytest.fixture
def prices():
    return Rates(building_idr_per_m2=8458200, assumed_floors=1, road_width_m=5.5,
                 road_idr_per_m=5732595, land_idr_per_ha={
                     "cropland": 18509985, "oil_palm": 198864835, "natural_forest": 91296529,
                 })


@pytest.fixture
def snapshot():
    with database.engine.connect() as conn:
        if not conn.scalar(text("SELECT to_regclass('catalog.imports')")):
            pytest.skip("Run data migrations first")
        if not impact.SOURCES.keys() <= impact.imported_layers(conn):
            pytest.skip("Import vector layers first")


def test_trees_crop_palm_and_no_double_pricing(prices):
    legend = {2: ("Trees", None), 5: ("Crops", "cropland"), 11: ("Industrial", "oil_palm"),
              12: ("Smallholder", "oil_palm"), 13: ("Roads", None), 14: ("Buildings", None)}
    result = land_loss({0: 2, 2: 5, 5: 1, 11: 1, 12: 2, 13: 1, 14: 2}, legend, prices)
    assert result.loss == 5 * 91296529 + 18509985 + 3 * 198864835
    assert (result.priced_area_ha, result.unpriced_area_ha, result.nodata_area_ha) == (9, 3, 2)
    trees = result.classes[0]
    assert trees.label == "Trees" and trees.category == "natural_forest"
    assert trees.pricing_assumption == "trees_as_natural_forest"
    assert trees.loss == 5 * 91296529
    assert idr(0.5, 1) == 1


def test_trees_use_configured_rate_and_require_it(prices):
    prices.land_idr_per_ha["natural_forest"] = 101
    assert land_loss({2: 0.5}, {2: ("Trees", None)}, prices).loss == 51
    del prices.land_idr_per_ha["natural_forest"]
    with pytest.raises(HTTPException) as error:
        land_loss({2: 0.5}, {2: ("Trees", None)}, prices)
    assert error.value.status_code == 503


def test_raster_area_hole_nodata_and_strips(monkeypatch):
    import numpy as np
    from rasterio.io import MemoryFile
    from rasterio.transform import from_origin
    from app import landcover

    with MemoryFile() as file, file.open(
        driver="GTiff", crs="EPSG:3857", width=3, height=3, count=1,
        dtype="uint8", nodata=0, transform=from_origin(0, 30, 10, 10),
    ) as ds:
        ds.write(np.array([[5,5,5],[0,11,12],[1,2,3]], dtype="uint8"), 1)
        area = {"type":"Polygon","coordinates":[
            [[0,0],[30,0],[30,30],[0,30],[0,0]],
            [[10,10],[10,20],[20,20],[20,10],[10,10]],
        ]}
        values = landcover.class_areas(ds, area)
        assert 11 not in values
        assert values[0] == pytest.approx(0.009933, abs=0.000001)
        assert values[5] == pytest.approx(3 * values[0])
        assert sum(values.values()) == pytest.approx(8 * values[0])
        # Force multiple strips, including a shorter final strip.
        monkeypatch.setattr(landcover, "STRIP_PIXELS", 6)
        assert landcover.class_areas(ds, area) == pytest.approx(values)
        separated = {"type": "MultiPolygon", "coordinates": [
            [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]],
            [[[20, 20], [30, 20], [30, 30], [20, 30], [20, 20]]],
        ]}
        assert landcover.class_areas(ds, separated) == pytest.approx({1: values[1], 5: values[5] / 3})
        # Never return the first strip's partial totals after a timeout.
        clock = iter([0, 1, landcover.MAX_SCAN_SECONDS + 1])
        monkeypatch.setattr(landcover, "monotonic", lambda: next(clock))
        with pytest.raises(HTTPException) as exc:
            landcover.class_areas(ds, area)
        assert exc.value.status_code == 504
        assert exc.value.headers["X-WebGIS-Error"] == "landcover-timeout"


async def test_large_landcover_snapshot(client, snapshot):
    # About 31 million pixels, above the previous 25 million bounding-box limit.
    shape = {"type": "Polygon", "coordinates": [[
        [113, -1.8], [113.5, -1.8], [113.5, -1.3], [113, -1.3], [113, -1.8],
    ]]}
    payload = {"geometry": shape, "layers": list(impact.SOURCES), "include_feature_ids": False}
    response = await client.post(URL, json=payload)
    assert response.status_code == 200
    data = response.json()
    results = data["results"]
    land = results["landuse"]
    assert land["priced_area_ha"] > 0
    assert land["loss"] == sum(c.get("loss", 0) for c in land["classes"])
    assert data["total_loss"] == sum(results[key]["loss"] for key in ("roads", "buildings", "landuse"))


async def test_timeout_does_not_return_partial_estimate(client, snapshot, monkeypatch):
    from app import landcover
    monkeypatch.setattr(landcover, "MAX_SCAN_SECONDS", 0)
    payload = {"geometry": SAMPLE, "layers": ["buildings", "roads", "landuse"]}
    response = await client.post(URL, json=payload)
    assert response.status_code == 504
    assert response.headers["X-WebGIS-Error"] == "landcover-timeout"
    assert "total_loss" not in response.json()
    response = await client.post(URL, json={**payload, "layers": ["buildings", "roads"]})
    assert response.status_code == 200
    assert "landuse" not in response.json()["results"]


@pytest.mark.parametrize("fields", [
    {"damage_level": "light"}, {"damage_ratio": 0.45}, {"building_threshold": 0.5},
    {"layers": ["pois", "fire_events"]}, {"layers": ["roads", "roads"]},
    {"geometry": {"type":"Polygon","coordinates":[[[0,0],[1,1],[0,1],[1,0],[0,0]]]}},
])
async def test_scenario_and_input_validation(client, fields):
    response = await client.post(URL, json={"geometry":SAMPLE, **fields})
    assert response.status_code == 422


async def test_partial_building_and_road_selection(client, monkeypatch, prices):
    # Synthetic PostGIS fixtures. The building extends 4x beyond the AOI width.
    from contextlib import nullcontext
    from dataclasses import replace

    with database.engine.connect() as conn:
        conn.execute(text("""CREATE TEMP TABLE test_buildings ON COMMIT DROP AS
            SELECT 1 AS id, ST_MakeEnvelope(110,0,110.004,0.001,4326) AS geom"""))
        conn.execute(text("""CREATE TEMP TABLE test_roads ON COMMIT DROP AS
            SELECT id, fclass, bridge, tunnel, ST_GeomFromText('LINESTRING(109 0,111 0)',4326) AS geom
            FROM (VALUES (1,'residential','F','F'),(2,'path','F','F'),
                         (3,'primary','T','F'),(4,'secondary','F','T')) AS f(id,fclass,bridge,tunnel)"""))
        monkeypatch.setattr(impact, "map_connection", lambda: nullcontext(conn))
        monkeypatch.setattr(impact, "load_rates", lambda conn: prices)
        monkeypatch.setattr(impact, "imported_layers", lambda conn: {"buildings", "roads"})
        for layer in ("buildings", "roads"):
            monkeypatch.setitem(impact.SOURCES, layer,
                                replace(impact.SOURCES[layer], table=f"pg_temp.test_{layer}"))
        payload = {"geometry":{"type":"Polygon","coordinates":[[
            [110,0],[110.001,0],[110.001,0.001],[110,0.001],[110,0]
        ]]}}
        response = await client.post(URL, json=payload)
    assert response.status_code == 200
    result = response.json()["results"]
    b, r = result["buildings"], result["roads"]
    assert b["affected_area_m2"] == pytest.approx(12309.07, abs=0.1)
    assert b["loss"] == round(b["affected_area_m2"] * 8458200)
    assert r["feature_ids"] == [1] and r["excluded_count"] == 3
    assert r["affected_length_m"] == pytest.approx(111.31949, abs=0.001)
    assert r["excluded_length_m"] == pytest.approx(3 * r["affected_length_m"])
    assert r["loss"] == round(r["affected_length_m"] * 5732595)


async def test_impact_snapshot_and_pagination(client, snapshot):
    rates = (await client.get("/api/v1/costs")).json()
    assert rates["road_idr_per_m"] == 5732595 and rates["building_idr_per_m2"] == 8458200
    data = {"geometry": SAMPLE, "layers":["buildings","roads","pois","fire_events"], "limit":1}
    first = await client.post(URL, json=data)
    assert first.status_code == 200
    result = first.json()
    b, r = result["results"]["buildings"], result["results"]["roads"]
    assert b["count"] > 1 and len(b["feature_ids"]) == 1
    assert "loss" not in result["results"]["pois"]
    assert "loss" not in result["results"]["fire_events"]
    assert result["total_loss"] == b["loss"] + r["loss"]
    assert b["loss"] == int((Decimal(str(b["affected_area_m2"])) * 8458200)
                             .to_integral_value(rounding=ROUND_HALF_UP))
    next_page = (await client.post(URL, json={**data, "offset":1})).json()
    assert next_page["total_loss"] == result["total_loss"]
    assert next_page["results"]["buildings"]["feature_ids"] != b["feature_ids"]
    road_only = (await client.post(URL, json={**data, "layers":["roads"], "include_feature_ids":False})).json()
    assert set(road_only["results"]) == {"roads"}
    assert road_only["total_loss"] == r["loss"]
    assert "feature_ids" not in road_only["results"]["roads"]


async def test_raster_snapshot(client, snapshot):
    with database.engine.connect() as conn:
        if not conn.scalar(text("SELECT count(*) FROM catalog.rasters WHERE id='hybrid_2020'")):
            pytest.skip("Import raster first")
    response = await client.post(URL, json={"geometry":SAMPLE, "layers":["landuse"]})
    assert response.status_code == 200
    land = response.json()["results"]["landuse"]
    assert land["source"] == "hybrid_2020"
    assert 4.4 < land["priced_area_ha"] + land["unpriced_area_ha"] + land["nodata_area_ha"] < 5.4
    assert response.json()["total_loss"] == sum(c.get("loss",0) for c in land["classes"])


@pytest.mark.parametrize("x,y,code,pixels", [
    (114.6, -3.25, 5, 318),
    (110.0, -0.8, 11, 448),
    (110.4, -1.7, 12, 194),
])
async def test_observed_land_classes(client, snapshot, x, y, code, pixels):
    """Centre-pixel counts independently checked against the local QGIS raster."""
    with database.engine.connect() as conn:
        if not conn.scalar(text("SELECT count(*) FROM catalog.rasters WHERE id='hybrid_2020'")):
            pytest.skip("Import raster first")
    shape = {"type": "Polygon", "coordinates": [[
        [x-.001, y-.001], [x+.001, y-.001], [x+.001, y+.001],
        [x-.001, y+.001], [x-.001, y-.001],
    ]]}
    response = await client.post(URL, json={"geometry": shape, "layers": ["landuse"]})
    assert response.status_code == 200
    result = response.json()
    land = result["results"]["landuse"]
    priced = {item["code"]: item for item in land["classes"] if "loss" in item}
    assert set(priced) <= {code, 2}
    selected = priced[code]
    assert land["priced_area_ha"] == pytest.approx(sum(item["area_ha"] for item in priced.values()))
    # Analytic area correction for a Web Mercator pixel on the WGS84 ellipsoid.
    from math import cos, radians, sin
    lat = radians(y)
    e2 = 0.00669437999014
    cell_ha = 0.01 * cos(lat)**2 * (1-e2) / (1-e2*sin(lat)**2)**2
    assert selected["area_ha"] == pytest.approx(pixels * cell_ha, rel=0.00001)
    rate = 18509985 if code == 5 else 198864835
    assert selected["loss"] == round(selected["area_ha"] * rate)
    tree_loss = idr(priced[2]["area_ha"], 91296529) if 2 in priced else 0
    assert result["total_loss"] == selected["loss"] + tree_loss


async def test_missing_raster_never_silently_returns_zero(client, monkeypatch, snapshot):
    from app import landcover

    def missing(*args, **kwargs):
        raise FileNotFoundError("private path")

    monkeypatch.setattr(landcover.rasterio, "open", missing)
    response = await client.post(URL, json={"geometry": SAMPLE, "layers": ["landuse"]})
    assert response.status_code == 503
    assert "private path" not in response.text
    assert "total_loss" not in response.json()
    response = await client.post(URL, json={"geometry": SAMPLE, "layers": ["buildings"]})
    assert response.status_code == 200
    assert response.json()["total_loss"] > 0


async def test_landuse_overlay_preserves_prices(client, snapshot, monkeypatch):
    from base64 import b64decode

    shape = {"type": "Polygon", "coordinates": [[
        [117, 2.22], [117.12, 2.22], [117.12, 2.34], [117, 2.34], [117, 2.22],
    ]]}
    payload = {"geometry": shape, "layers": ["landuse"], "include_tree_preview": True}
    response = await client.post(URL, json=payload)
    assert response.status_code == 200
    land = response.json()["results"]["landuse"]
    for item in land["classes"]:
        assert sum(item["osm_ha"].values()) == pytest.approx(item["area_ha"])
        assert ("loss" in item) == (item["code"] in {2, 5, 11, 12})
    trees = next(item for item in land["classes"] if item["code"] == 2)
    assert trees["osm_ha"]["orchard_palm_hint"] == pytest.approx(991.16, abs=0.01)
    assert {"unmapped", "forest", "orchard_palm_hint", "residential"} <= trees["osm_ha"].keys()
    assert trees["loss"] == idr(trees["area_ha"], 91296529) == 476330442409
    assert trees["pricing_assumption"] == "trees_as_natural_forest"
    assert land["loss"] == 2003335255959 + trees["loss"]
    assert any("天然林" in note for note in response.json()["warnings"])
    assert land["priced_area_ha"] == pytest.approx(sum(i["area_ha"] for i in land["classes"] if "loss" in i))
    assert land["unpriced_area_ha"] == pytest.approx(sum(i["area_ha"] for i in land["classes"] if "loss" not in i))
    preview = land["tree_preview"]
    assert max(preview["width"], preview["height"]) == 512
    pixels = b64decode(preview["pixels"])
    assert len(pixels) == preview["width"] * preview["height"]
    assert {"transparent", "forest", "orchard_palm_hint", "unmapped"} <= {
        preview["tags"][i] for i in set(pixels)
    }

    monkeypatch.setattr(impact, "imported_layers", lambda conn: {"provinces"})
    fallback = await client.post(URL, json=payload)
    assert fallback.status_code == 200
    assert any("OSM" in note for note in fallback.json()["warnings"])
    assert fallback.json()["total_loss"] == response.json()["total_loss"] == land["loss"]
    original = fallback.json()["results"]["landuse"]
    assert "tree_preview" not in original
    assert all("osm_ha" not in item for item in original["classes"])
