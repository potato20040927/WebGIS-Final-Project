"""Check a public or loopback gateway against the team's 2020 snapshot."""
import json
import sys
from urllib.request import Request, urlopen

base = sys.argv[1].rstrip("/") + "/api/v1/"


def request(path, payload=None):
    body = json.dumps(payload).encode() if payload else None
    req = Request(base + path, data=body, headers={"Content-Type": "application/json"})
    with urlopen(req, timeout=45) as result:
        return json.load(result)


health = request("health")
if health != {"status": "ok", "postgis": "ok"}:
    raise SystemExit(health)

sample = {
    "geometry": {"type": "Polygon", "coordinates": [[
        [114.584, -3.33], [114.586, -3.33], [114.586, -3.328],
        [114.584, -3.328], [114.584, -3.33],
    ]]},
    "layers": ["buildings", "roads", "landuse", "pois", "fire_events", "provinces"],
    "include_feature_ids": False,
}
intersection = request("analysis/intersect", sample)
loss = request("analysis/impact", dict(sample, include_tree_preview=True))
stats = (intersection["results"]["buildings"]["count"], loss["total_loss"], loss["currency"])
# Equivalent arm64/amd64 PostGIS area measurements differ by <0.0001 m².
if stats[0] != 125 or abs(stats[1] - 154881588977) > 1000 or stats[2] != "IDR":
    raise SystemExit(f"Unexpected snapshot result: {stats}")
if sum(loss["results"][k]["loss"] for k in ("buildings", "roads", "landuse")) != stats[1]:
    raise SystemExit("Loss components do not add up")
print("PostGIS, intersection and impact OK", stats)
