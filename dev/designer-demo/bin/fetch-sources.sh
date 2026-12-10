#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
command -v git >/dev/null
command -v python3 >/dev/null
mkdir -p .cache sources
manifest=$(mktemp)
trap 'rm -f "$manifest"' EXIT
python3 - <<'PY' > "$manifest"
import json, re
from pathlib import Path
items = json.loads(Path('sources.lock.json').read_text())
assert set(items) == {'admin-api', 'admin-client', 'contract-api', 'earnings-api', 'treetracker-api'}
for name, entry in items.items():
    repository = entry['repository']
    commit = entry['commit']
    assert re.fullmatch(r'https://github\.com/(SebastianGaertnersAI|Greenstand)/treetracker-[a-z-]+\.git', repository)
    assert re.fullmatch(r'[0-9a-f]{40}', commit), 'Pin full commit hashes, not moving branches'
    print(name, repository, commit, sep='\t')
PY
while IFS=$'\t' read -r name repository commit; do
  cache=".cache/$name.git"
  if [ ! -d "$cache" ]; then git init --bare "$cache" >/dev/null; fi
  git -C "$cache" fetch --depth=1 "$repository" "$commit"
  actual=$(git -C "$cache" rev-parse FETCH_HEAD)
  [ "$actual" = "$commit" ] || { echo 'Source commit mismatch' >&2; exit 1; }
  stage=$(mktemp -d "sources/.${name}.XXXXXX")
  git -C "$cache" archive "$commit" | tar -x -C "$stage"
  # Frontend config is regenerated explicitly; no old local/prod env files enter builds.
  find "$stage" -type f -name '.env*' -delete
  rm -rf "sources/$name"
  mv "$stage" "sources/$name"
  echo "Prepared $name at $commit"
done < "$manifest"
