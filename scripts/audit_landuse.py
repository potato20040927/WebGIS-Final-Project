"""Read-only five-province audit. Run inside the API container as described in docs/data.md."""
import json
from time import monotonic
import sys

import numpy as np
import rasterio
from rasterio.windows import Window
from sqlalchemy import text

from app.database import engine
from app.landcover import row_hectares
from app.landuse import Overlay, load_polygons


def audit():
    started = monotonic()
    with engine.connect() as conn:
        conn.execute(text("SET LOCAL statement_timeout = '120s'"))
        overlay = Overlay(load_polygons(conn, None))
        province_ha = conn.scalar(text("SELECT ST_Area(ST_Transform(geom,6933))/10000 FROM spatial.study_area"))
        osm_ha = conn.scalar(text("""
            SELECT ST_Area(ST_Union(ST_Transform(geom,6933)))/10000 FROM spatial.landuse
        """))
    print("Vector coverage", osm_ha / province_ha, file=sys.stderr)
    totals = np.zeros(15)
    # This COG was already cut to the study area. NoData includes the exterior.
    with rasterio.open("data/processed/lulc/kalimantan_2020.tif") as ds:
        weights = row_hectares(ds.transform, ds.height)
        size = 4096
        for y in range(0, ds.height, size):
            for x in range(0, ds.width, size):
                block = Window(x, y, min(size, ds.width-x), min(size, ds.height-y))
                codes = ds.read(1, window=block)
                if not codes.any():
                    continue
                rows = weights[y:y + block.height]
                for row, ha in zip(codes, rows, strict=True):
                    totals += np.bincount(row, minlength=15) * ha
                overlay.add(codes, codes != 0, ds.window_transform(block), rows)
            print(f"{min(y+size,ds.height)}/{ds.height} rows, {monotonic()-started:.1f}s", file=sys.stderr)
    print(json.dumps({
        "province_ha": province_ha, "osm_union_ha": osm_ha,
        "valid_raster_ha": sum(totals[1:]),
        "classes": {code: {"area_ha": total, "osm_ha": overlay.breakdown(code, total)}
                    for code, total in enumerate(totals) if code and total},
    }, indent=2))


if __name__ == "__main__":
    audit()
