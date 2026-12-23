"""Cross-tabulate OSM polygons on the native land-cover grid, without changing prices."""
from base64 import b64encode
from dataclasses import dataclass
import re

from fastapi import HTTPException
import numpy as np
from rasterio.features import rasterize
from rasterio.transform import array_bounds
from rasterio.windows import bounds
from sqlalchemy import text

# Only explicit commodity names in agricultural polygons are useful hints.
# A factory name such as "Palm Oil Mill" cannot establish the crop on the ground.
PALM = re.compile(r"\b(?:sawit|palm\s+oil|oil\s+palm)\b", re.I)
RUBBER = re.compile(r"\b(?:karet|rubber)\b", re.I)
PROCESSING = re.compile(r"\b(?:mill|factory|pabrik|processing|nursery)\b", re.I)


def land_tag(fclass: str | None, name: str | None) -> str:
    if fclass in ("orchard", "farmland") and name and not PROCESSING.search(name):
        palm, rubber = bool(PALM.search(name)), bool(RUBBER.search(name))
        if palm != rubber:
            return fclass + ("_palm_hint" if palm else "_rubber_hint")
    return fclass or "unknown"


@dataclass
class Polygon:
    tag: str
    geometry: dict
    bounds: tuple[float, float, float, float]


def load_polygons(conn, area: bytes | None) -> list[Polygon]:
    # The source is already clipped to the five provinces. A bbox filter uses GiST.
    # The exact AOI mask is applied once, together with the raster classes.
    where = "WHERE geom && ST_GeomFromEWKB(:area)" if area is not None else ""
    query = text(f"""
        WITH projected AS MATERIALIZED (
            SELECT fclass, name, ST_Transform(geom,3857) AS g
            FROM spatial.landuse {where}
        )
        SELECT fclass, name, CAST(ST_AsGeoJSON(g, 6) AS json) AS geometry,
               ST_XMin(g), ST_YMin(g), ST_XMax(g), ST_YMax(g)
        FROM projected
    """)
    return [Polygon(land_tag(row[0], row[1]), row[2], tuple(row[3:]))
            for row in conn.execute(query, {"area": area})]


class Overlay:
    """Accumulate hectares for each (raster code, OSM tag) pair across disjoint blocks."""

    def __init__(self, polygons: list[Polygon], preview: bool = False):
        self.preview = preview
        self.image = None
        self.tags = ["unmapped", "conflict", *sorted({p.tag for p in polygons})]
        ids = {tag: idx for idx, tag in enumerate(self.tags)}
        ordered = sorted(polygons, key=lambda p: p.tag)
        self.shapes = [(p.geometry, ids[p.tag]) for p in ordered]
        self.bounds = np.array([p.bounds for p in ordered]).reshape(-1, 4)
        self.areas = np.zeros((15, len(self.tags)))

    def prepare_preview(self, window, transform):
        # Sample at output cell centres. The overlay spans the exact source window.
        scale = max(1, max(window.width, window.height) / 512)
        width = max(1, round(window.width / scale))
        height = max(1, round(window.height / scale))
        self.extent = bounds(window, transform)
        self.x = ((np.arange(width) + 0.5) * window.width / width).astype(int)
        self.y = ((np.arange(height) + 0.5) * window.height / height).astype(int)
        self.image = np.zeros((height, width), dtype=np.uint8)

    def tree_preview(self) -> dict | None:
        if self.image is None or not self.image.any():
            return None
        return {
            "extent": self.extent, "width": self.image.shape[1], "height": self.image.shape[0],
            "tags": ["transparent", *self.tags], "pixels": b64encode(self.image.tobytes()).decode(),
        }

    def grid(self, shape, transform):
        west, south, east, north = array_bounds(*shape, transform)
        x0, y0, x1, y1 = self.bounds.T
        matches = np.flatnonzero((x0 < east) & (x1 > west) & (y0 < north) & (y1 > south))
        if not matches.size:
            return None
        shapes = [self.shapes[i] for i in matches]
        # Rasterio uses last-hit wins. The largest and smallest tag IDs agree
        # exactly when all overlapping records have the same classification.
        kwargs = dict(out_shape=shape, transform=transform, dtype="uint16",
                      all_touched=False, skip_invalid=False)
        high = rasterize(shapes, **kwargs)
        if shapes[0][1] != shapes[-1][1]:
            low = rasterize(shapes[::-1], **kwargs)
            high[high != low] = 1
        return high

    def add(self, codes, inside, transform, hectares, offset=0):
        grid = self.grid(codes.shape, transform)
        if self.image is not None:
            start, end = self.y.searchsorted([offset, offset + codes.shape[0]])
            sample = np.ix_(self.y[start:end] - offset, self.x)
            trees = inside[sample] & (codes[sample] == 2)
            self.image[start:end] = np.where(trees, 1 if grid is None else grid[sample] + 1, 0)
        if grid is None:
            return
        # Code 0 is NoData and must not be assigned an OSM class.
        # Unmapped areas are computed by subtraction from the original totals.
        for row, tags, mask, weight in zip(codes, grid, inside, hectares, strict=True):
            valid = mask & (tags != 0) & (row != 0)
            if valid.any():
                indices = row[valid].astype(np.int32) * len(self.tags) + tags[valid]
                self.areas += np.bincount(indices, minlength=self.areas.size).reshape(self.areas.shape) * weight

    def breakdown(self, code: int, total: float) -> dict[str, float]:
        parts = {self.tags[i]: float(v) for i, v in enumerate(self.areas[code]) if v > 0}
        remaining = total - sum(parts.values())
        if remaining < -1e-6:
            raise HTTPException(503, "土地套疊面積超出原圖層面積。")
        if remaining > 1e-6:
            parts["unmapped"] = remaining
        return dict(sorted(parts.items(), key=lambda pair: -pair[1]))
