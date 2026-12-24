-- The team snapshot is immutable. Keep display centers separate from the source tables.
CREATE SCHEMA IF NOT EXISTS display;
CREATE MATERIALIZED VIEW IF NOT EXISTS display.building_centers AS
SELECT (ST_XMin(geom) + ST_XMax(geom))/2 AS lon,
       (ST_YMin(geom) + ST_YMax(geom))/2 AS lat
FROM spatial.buildings;
ANALYZE display.building_centers;

-- Compute the same 16 by 16 groups as overview_sql once per regional tile.
-- Limit generated XYZ bounds to the snapshot extent before joining any points.
CREATE MATERIALIZED VIEW IF NOT EXISTS display.building_cells AS
WITH extent AS MATERIALIZED (
    SELECT ST_MakeEnvelope(min(lon),min(lat),max(lon),max(lat),4326) AS area
    FROM display.building_centers
), tiles AS MATERIALIZED (
    SELECT z,x,y,ST_Transform(ST_TileEnvelope(z,x,y),4326) AS box
    FROM generate_series(5,7) z
    CROSS JOIN LATERAL generate_series(0,(1<<z)-1) x
    CROSS JOIN LATERAL generate_series(0,(1<<z)-1) y
    CROSS JOIN extent
    WHERE ST_Transform(ST_TileEnvelope(z,x,y),4326) && area
), limits AS MATERIALIZED (
    SELECT z,x,y,ST_XMin(box) AS west, ST_XMax(box) AS east,
           ST_YMin(box) AS south, ST_YMax(box) AS north FROM tiles
)
SELECT z,x,y,cell.* FROM limits
CROSS JOIN LATERAL (
    SELECT count(*) AS cluster_count, avg(lon) AS lon, avg(lat) AS lat
    FROM display.building_centers
    WHERE lon >= west AND lon < east AND lat >= south AND lat < north
    GROUP BY width_bucket(lon,west,east,16), width_bucket(lat,south,north,16)
) cell;
GRANT USAGE ON SCHEMA display TO webgis_app;
GRANT SELECT ON display.building_cells TO webgis_app;
ANALYZE display.building_cells;
