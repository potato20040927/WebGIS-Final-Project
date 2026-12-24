#!/bin/bash
# Installed once on the VM. Only the backend image follows main.
set -euo pipefail
cd /opt/webgis
exec 9>/run/webgis-update.lock
flock -n 9 || exit 0
repo=potato20040927/WebGIS-Final-Project
if [[ ! -d source.git ]]; then git init --bare source.git; fi
git --git-dir=source.git fetch --quiet --depth=1 "https://github.com/$repo.git" refs/heads/main
sha=$(git --git-dir=source.git rev-parse FETCH_HEAD)
tree=$(git --git-dir=source.git rev-parse "$sha:backend")
if [[ -f deployed-tree && $(cat deployed-tree) == "$tree" ]]; then exit 0; fi

# No GitHub token, VM key or cloud role is required by the workflow.
url="https://api.github.com/repos/$repo/actions/workflows/backend.yml/runs?branch=main&event=push&head_sha=$sha&per_page=1"
curl -fsS --max-time 30 "$url" | python3 -c '
import json, sys
runs = json.load(sys.stdin)["workflow_runs"]
if not runs or runs[0]["head_sha"] != sys.argv[1] or runs[0]["conclusion"] != "success":
    sys.exit("Waiting for a successful main workflow for " + sys.argv[1])
' "$sha"

dc() { docker compose -f compose.yaml -f compose.gcp.yaml "$@"; }
git --git-dir=source.git archive "$sha:backend" | docker build -t webgis-cloud-api:candidate -
# Test the candidate with read-only app access before switching traffic.
docker run --rm --network kalimantan-webgis-cloud_default -e DB_HOST=db -e BUILDING_CENTERS=true \
    -v kalimantan-webgis-cloud_api_auth:/auth/api:ro \
    -v /opt/webgis/data/processed:/service/data/processed:ro \
    webgis-cloud-api:candidate python -m pytest -q -p no:cacheprovider

docker tag webgis-cloud-api:current webgis-cloud-api:previous
docker tag webgis-cloud-api:candidate webgis-cloud-api:current
activate() { dc up -d --no-build --no-deps --force-recreate --wait --wait-timeout 120 api; }
site=$(sed -n 's/^API_SITE=//p' .env)
if activate && python3 deploy/check-api.py "https://$site"; then
    echo "$tree" > deployed-tree
    echo "Deployed $sha"
else
    echo 'Restoring the previous API image' >&2
    docker tag webgis-cloud-api:previous webgis-cloud-api:current
    activate
    exit 1
fi
