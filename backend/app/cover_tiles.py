"""Display-only XYZ tiles from the same categorical COG used for analysis."""
from math import pi
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, HTTPException, Path as Param, Response

router = APIRouter(prefix="/api/v1", tags=["Map"])
COG = Path("data/processed/lulc/kalimantan_2020.tif")
# Colours indexed by the source code. Both cloud codes share one legend entry.
COLORS = {
    1: "#3896d1", 2: "#83c58b", 3: "#d2df83", 4: "#42bdb6", 5: "#f3bd43",
    6: "#acaa63", 7: "#da8071", 8: "#dfc8aa", 9: "#eff2f5", 10: "#eff2f5",
    11: "#008574", 12: "#87b626", 13: "#735450", 14: "#634c92",
}
MAX_ZOOM = 14
HALF_WORLD = pi * 6378137


@router.get("/landcover", summary="2020 土地覆蓋圖磚狀態與圖例色碼")
def info():
    return {"available": COG.is_file(), "colors": COLORS, "max_zoom": MAX_ZOOM}


def render(z, x, y):
    import numpy as np
    import rasterio
    from rasterio.io import MemoryFile
    from rasterio.windows import from_bounds

    span = HALF_WORLD * 2 / (1 << z)
    west, north = x * span - HALF_WORLD, HALF_WORLD - y * span
    east, south = west + span, north - span
    with rasterio.open(COG) as ds:
        if ds.crs != rasterio.crs.CRS.from_epsg(3857) or ds.nodata != 0:
            raise HTTPException(503, "土地覆蓋網格規格不符。")
        b = ds.bounds
        if east <= b.left or west >= b.right or south >= b.top or north <= b.bottom:
            codes = np.zeros((256, 256), dtype="uint8")
        else:
            window = from_bounds(west, south, east, north, ds.transform)
            codes = ds.read(1, window=window, boundless=True, fill_value=0,
                            out_shape=(256, 256), resampling=rasterio.enums.Resampling.nearest)
    if codes.max() > max(COLORS):
        raise HTTPException(503, "土地覆蓋網格含未登錄的分類。")
    palette = {code: (*bytes.fromhex(color[1:]), 255) for code, color in COLORS.items()}
    palette[0] = (0, 0, 0, 0)
    # A transparent PNG, even on empty tiles, prevents spurious image-load errors.
    with MemoryFile() as png:
        with png.open(driver="PNG", count=1, width=256, height=256, dtype="uint8") as dst:
            dst.write(codes, 1)
            dst.write_colormap(1, palette)
        return png.read()


@router.get("/tiles/landcover/{z}/{x}/{y}.png", response_class=Response,
            summary="2020 土地覆蓋圖磚", responses={200: {"content": {"image/png": {}}}})
def tile(z: Annotated[int, Param(ge=5, le=MAX_ZOOM)], x: Annotated[int, Param(ge=0)],
         y: Annotated[int, Param(ge=0)]):
    if x >= 1 << z or y >= 1 << z:
        raise HTTPException(422, "Invalid XYZ tile coordinates")
    try:
        data = render(z, x, y)
    except (ImportError, OSError) as exc:
        raise HTTPException(503, "無法讀取土地覆蓋圖磚，請檢查網格掛載。") from exc
    return Response(data, media_type="image/png", headers={"Cache-Control": "public, max-age=3600"})
