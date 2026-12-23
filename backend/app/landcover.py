"""Read pixel-centre classes from the local 2020 COG, in bounded windows."""
from pathlib import Path
from time import monotonic

import numpy as np
import rasterio
from fastapi import HTTPException
from rasterio.errors import RasterioError, WindowError
from rasterio.features import geometry_mask, geometry_window
from rasterio.warp import transform
from rasterio.windows import Window

from .landuse import Overlay

# Bound working memory per strip, independently of the size of the selection.
STRIP_PIXELS = 4_194_304
MAX_SCAN_SECONDS = 30


def row_hectares(affine, height: int) -> np.ndarray:
    """Web Mercator rows have varying ground area. Measure cell edges in EPSG:6933."""
    northings = affine.f + np.arange(height + 1) * affine.e
    eastings = np.full(height + 1, affine.c)
    eastings[1] += affine.a
    xs, ys = transform(3857, 6933, eastings, northings)
    return abs(xs[1] - xs[0]) * np.abs(np.diff(ys)) / 10000


def class_areas(dataset, geometry: dict, overlay: Overlay | None = None) -> dict[int, float]:
    """The input geometry has already been clipped to the five provinces in 3857."""
    if (dataset.crs != rasterio.crs.CRS.from_epsg(3857) or dataset.nodata != 0
            or dataset.res != (10, 10) or dataset.count != 1
            or dataset.transform.b or dataset.transform.d):
        raise HTTPException(503, "土地覆蓋網格規格與登錄資料不符。")
    if not geometry["coordinates"]:
        return {}
    try:
        window = geometry_window(dataset, [geometry])
    except WindowError:
        raise HTTPException(503, "研究區與土地覆蓋網格範圍不符。") from None
    deadline = monotonic() + MAX_SCAN_SECONDS
    if overlay is not None and overlay.preview:
        overlay.prepare_preview(window, dataset.transform)
    totals = np.zeros(15)
    rows = max(1, min(1024, STRIP_PIXELS // int(window.width)))
    # All pixels in the same row have the same area. Count classes per row
    # instead of materialising a float64 weight for every selected pixel.
    hectares = row_hectares(dataset.window_transform(window), int(window.height))
    for offset in range(0, int(window.height), rows):
        if monotonic() >= deadline:
            raise HTTPException(504, "土地覆蓋分析逾時，請縮小範圍或只估算建築與道路。",
                                headers={"X-WebGIS-Error": "landcover-timeout"})
        block = Window(window.col_off, window.row_off + offset, window.width,
                       min(rows, window.height - offset))
        affine = dataset.window_transform(block)
        shape = (int(block.height), int(block.width))
        inside = geometry_mask([geometry], shape, affine, invert=True, all_touched=False)
        if not inside.any():
            continue
        codes = dataset.read(1, window=block)
        weights = hectares[offset:offset + shape[0]]
        for row, mask, weight in zip(codes, inside, weights):
            if not mask.any():
                continue
            values = row if mask.all() else row[mask]
            if values.min() < 0 or values.max() >= len(totals):
                raise HTTPException(503, "土地覆蓋網格含未登錄的分類。")
            totals += np.bincount(values, minlength=len(totals)) * weight
        if overlay is not None:
            overlay.add(codes, inside, affine, weights, offset)
    return {i: float(value) for i, value in enumerate(totals) if value > 0}


def read_landcover(geometry: dict, overlay: Overlay | None = None) -> dict[int, float]:
    # Never accept a GDAL path or URL from the client.
    path = Path("data/processed/lulc/kalimantan_2020.tif")
    try:
        with rasterio.open(path) as dataset:
            return class_areas(dataset, geometry, overlay)
    except (OSError, RasterioError) as exc:
        raise HTTPException(503, "土地覆蓋圖無法讀取，請檢查已處理的網格檔及掛載。") from exc
