#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
command -v docker >/dev/null
[ -f .env ] || { echo 'Copy .env.example to .env first.' >&2; exit 1; }
docker compose version >/dev/null
./bin/fetch-sources.sh
# Validate missing values/secret paths without displaying resolved configuration.
docker compose config --quiet
# Build before replacing running containers. Existing services keep running on build failure.
docker compose build
# Never applies migrations or affects other Compose projects.
docker compose up -d --wait --wait-timeout 180
docker compose ps
python3 - <<'PY'
import json, datetime
from pathlib import Path
release = {'deployed_at': datetime.datetime.now(datetime.timezone.utc).isoformat(),
           'sources': json.loads(Path('sources.lock.json').read_text())}
stamp = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ')
Path('release-' + stamp + '.json').write_text(json.dumps(release, indent=2) + '\n')
PY
echo 'Containers are healthy. Check the public HTTPS login and scoped views next.'
