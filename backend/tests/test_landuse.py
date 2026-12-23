from base64 import b64decode

import numpy as np
import pytest
from rasterio.io import MemoryFile
from rasterio.transform import from_origin

from app import landcover
from app.landuse import Overlay, Polygon, land_tag


@pytest.mark.parametrize("kind,name,expected", [
    ("orchard", "Kebun Sawit", "orchard_palm_hint"),
    ("farmland", "Oil Palm", "farmland_palm_hint"),
    ("orchard", "Kebun Karet", "orchard_rubber_hint"),
    ("industrial", "Palm Oil", "industrial"),
    ("forest", "Kebun Sawit", "forest"),
    ("orchard", "Palm Oil Mill", "orchard"),
    ("orchard", "Sawit / Karet", "orchard"),
    ("farmland", None, "farmland"),
])
def test_name_hints(kind, name, expected):
    assert land_tag(kind, name) == expected


def test_overlay_disjoint_totals_and_preview(monkeypatch):
    def rectangle(tag, left, right):
        ring = [[left, 0], [right, 0], [right, 30], [left, 30], [left, 0]]
        return Polygon(tag, {"type": "Polygon", "coordinates": [ring]}, (left, 0, right, 30))

    forest = rectangle("forest", 0, 20)
    orchard = rectangle("orchard_palm_hint", 10, 30)
    aoi = rectangle("", 0, 40).geometry
    aoi["coordinates"].append([[10, 10], [10, 20], [20, 20], [20, 10], [10, 10]])
    with MemoryFile() as file, file.open(
        driver="GTiff", crs="EPSG:3857", width=4, height=3, count=1,
        dtype="uint8", nodata=0, transform=from_origin(0, 30, 10, 10),
    ) as ds:
        ds.write(np.array([[2, 2, 2, 2], [0, 2, 5, 2], [2, 2, 2, 2]], dtype="uint8"), 1)
        totals = landcover.class_areas(ds, aoi)
        cell = totals[0]
        for shapes, size in [([forest, forest, orchard], 12), ([orchard, forest], 4)]:
            monkeypatch.setattr(landcover, "STRIP_PIXELS", size)
            overlay = Overlay(shapes, preview=True)
            assert landcover.class_areas(ds, aoi, overlay) == pytest.approx(totals)
            assert overlay.breakdown(2, totals[2]) == pytest.approx({
                "forest": 2 * cell, "conflict": 2 * cell,
                "orchard_palm_hint": 2 * cell, "unmapped": 3 * cell,
            })
            assert overlay.breakdown(5, totals[5]) == {"orchard_palm_hint": totals[5]}
            assert not overlay.areas[0].any()
            preview = overlay.tree_preview()
            assert preview["extent"] == (0, 0, 40, 30)
            tags = [preview["tags"][i] for i in b64decode(preview["pixels"])]
            row = ["forest", "conflict", "orchard_palm_hint", "unmapped"]
            assert tags == row + ["transparent"] * 3 + ["unmapped"] + row

        empty = Overlay([])
        landcover.class_areas(ds, aoi, empty)
        assert empty.breakdown(2, totals[2]) == {"unmapped": totals[2]}
        assert empty.tree_preview() is None
