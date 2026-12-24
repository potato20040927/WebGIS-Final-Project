"""Render lightweight, display-only vector tiles from the imported snapshot."""
from typing import Annotated

from fastapi import APIRouter, HTTPException, Path, Response
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from .database import engine, settings
from .layers import SOURCES, Layer

router = APIRouter(prefix="/api/v1/tiles", tags=["Map"])
MVT = "application/vnd.mapbox-vector-tile"


def overview_sql(layer: Layer, *, cached_centers: bool = False) -> str:
    """One symbol per occupied cell. Counts are for display only, never feature IDs."""
    if layer == "buildings":
        # Represent a footprint by the centre of its envelope, not every intersected tile.
        position = "(ST_XMin(geom)+ST_XMax(geom))/2 AS lon, (ST_YMin(geom)+ST_YMax(geom))/2 AS lat"
    else:
        position = "ST_X(geom) AS lon, ST_Y(geom) AS lat"
    cells = f"""
        limits AS MATERIALIZED (
            SELECT ST_XMin(box) AS west, ST_XMax(box) AS east,
                   ST_YMin(box) AS south, ST_YMax(box) AS north FROM bounds
        ), points AS MATERIALIZED (
            SELECT {position} FROM {SOURCES[layer].table}, bounds WHERE geom && box
        ), cells AS (
            SELECT count(*) AS cluster_count, avg(lon) AS lon, avg(lat) AS lat
            FROM points, limits
            WHERE lon >= west AND lon < east AND lat >= south AND lat < north
            GROUP BY width_bucket(lon,west,east,16), width_bucket(lat,south,north,16)
        )
    """
    if layer == "buildings" and cached_centers:
        cells = """cells AS (
            SELECT cluster_count, lon, lat FROM display.building_cells
            WHERE z=:z AND x=:x AND y=:y
        )"""
    return f"""
        WITH bounds AS (
            SELECT ST_TileEnvelope(:z,:x,:y) AS tile,
                   ST_Transform(ST_TileEnvelope(:z,:x,:y),4326) AS box
        ), {cells}, features AS (
            SELECT cluster_count, ST_AsMVTGeom(
                ST_Transform(ST_SetSRID(ST_MakePoint(lon,lat),4326),3857), tile
            ) AS geom FROM cells, bounds
        )
        SELECT ST_AsMVT(features, :layer, 4096, 'geom') FROM features
    """


def render_tile(layer: Layer, z: int, x: int, y: int) -> bytes:
    # Only allow fixed local table names. Use the spatial index before transforming.
    if layer not in SOURCES:
        raise ValueError(layer)
    table = SOURCES[layer].table
    overview = z < SOURCES[layer].detail_zoom
    if overview and layer in ("buildings", "fire_events"):
        with engine.connect() as conn:
            # Regional groups are prepared once during cloud snapshot restoration.
            cached = settings.building_centers and layer == "buildings" and z <= 7
            return bytes(conn.execute(text(overview_sql(layer, cached_centers=cached)),
                         {"layer": layer, "z": z, "x": x, "y": y}).scalar_one())
    shape = "ST_PointOnSurface(geom)" if overview and layer == "pois" else "geom"
    road_filter = ""
    if overview and layer == "roads":
        road_filter = "AND fclass IN ('motorway', 'trunk', 'primary', 'secondary')"
    # The native MVT ID field is numeric. Province ISO codes stay as text properties.
    id_arg = "" if layer == "provinces" else ", 'id'"
    # A single display category keeps the original feature ID and full detail lookup.
    category = ("CASE WHEN cardinality(classes) > 1 THEN 'conflict' ELSE classes[1] END AS fclass,"
                if layer == "landuse" else "")
    query = text(f"""
        WITH bounds AS (
            SELECT ST_TileEnvelope(:z,:x,:y) AS tile,
                   ST_Transform(ST_TileEnvelope(:z,:x,:y,margin => 64.0/4096),4326) AS search
        ), features AS (
            SELECT id, {category} ST_AsMVTGeom(ST_Transform({shape},3857), tile,4096,64,true) AS geom
            FROM {table} CROSS JOIN bounds
            WHERE geom && search {road_filter}
        )
        SELECT ST_AsMVT(features, :layer, 4096, 'geom'{id_arg})
        FROM features WHERE geom IS NOT NULL
    """)
    with engine.connect() as conn:
        return bytes(conn.execute(query, {"layer": layer, "z": z, "x": x, "y": y}).scalar_one())


@router.get(
    "/{layer}/{z}/{x}/{y}.pbf",
    summary="取得 XYZ 向量圖磚（顯示用）",
    response_class=Response,
    responses={
        200: {"content": {MVT: {"schema": {"type": "string", "format": "binary"}}}},
        204: {"description": "無物件或尚未達到該圖層的顯示層級"},
        503: {"description": "空間資料尚未就緒或暫時無法查詢"},
    },
)
def get_tile(
    layer: Layer, z: Annotated[int, Path(ge=0, le=22)],
    x: Annotated[int, Path(ge=0)], y: Annotated[int, Path(ge=0)],
):
    if x >= 2**z or y >= 2**z:
        raise HTTPException(422, "Invalid XYZ tile coordinates")
    if z < SOURCES[layer].min_zoom:
        return Response(status_code=204)
    try:
        data = render_tile(layer, z, x, y)
    except SQLAlchemyError:
        raise HTTPException(503, "Map data unavailable") from None
    if not data:
        return Response(status_code=204)
    return Response(data, media_type=MVT)
