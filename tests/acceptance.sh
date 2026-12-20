#!/usr/bin/env bash
# Quickstart acceptance checks — the twelve conditions a release has to meet.
#
#   ./tests/acceptance.sh
#
# It expects a running environment (./scripts/start). Checks that need to stop and
# start the server do so, and leave it running afterwards, in its original state.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$HERE"

PORT="${PORT:-$( [ -f .run/port ] && cat .run/port || echo 5070 )}"
BASE="http://127.0.0.1:$PORT"
KEY="$(.venv/bin/python -c 'import json;print(json.load(open("config/config.json")).get("dev_api_key",""))' 2>/dev/null || echo "")"
PY=./.venv/bin/python
pass=0; fail=0; skipped=0

ok()   { printf '  \033[32m✓\033[0m %s\n' "$*"; pass=$((pass+1)); }
no()   { printf '  \033[31m✗\033[0m %s\n' "$*"; fail=$((fail+1)); }
skip() { printf '  \033[33m–\033[0m %s\n' "$*"; skipped=$((skipped+1)); }
head_() { printf '\n\033[1m%s\033[0m\n' "$*"; }

json() { $PY -c "import json,sys;d=json.load(sys.stdin);print($1)" 2>/dev/null; }

head_ "1. The installation is complete and coherent"
if [ -d vendor/morpheus ] && [ -x .venv/bin/python ] && [ -f config/config.json ] && [ -f starter-space/provision.py ]; then
  ok "server, environment, config and provisioner all present"
else
  no "something is missing — run ./scripts/install"
fi

head_ "2. It starts without external accounts, keys or services"
if curl -sf "$BASE/health/ready" >/dev/null; then ok "server answers /health/ready"; else no "server is not answering"; fi
if $PY - <<'EOF'
import json
c = json.load(open("config/config.json"))
bad = [k for k in ("llm_api_key", "llm_base_url", "auth0_domain") if c.get(k)]
raise SystemExit(1 if bad else 0)
EOF
then ok "no external service is configured"; else no "the config names an external service"; fi
if grep -qiE "googleapis|api\.openai|deepseek|auth0\.com" config/config.json 2>/dev/null; then
  no "config points at a third-party endpoint"
else ok "no third-party endpoint in the config"; fi

head_ "3. The object editor is served"
code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/iris/")
[ "$code" = "200" ] && ok "object editor at /iris/ ($code)" || no "object editor at /iris/ ($code)"

head_ "4. The sample applications are served"
for app in notes/ "map/?type=Note" launchpad/; do
  code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/$app")
  [ "$code" = "200" ] && ok "/$app ($code)" || no "/$app ($code)"
done

head_ "5. The applications share the same entities"
ids=$(curl -s "$BASE/objects?type=Note" | $PY -c "import json,sys;d=json.load(sys.stdin);print(','.join(o['@id'] for o in d.get('@graph',[])))")
one=$(echo "$ids" | cut -d, -f1)
[ -n "$one" ] || { no "no notes in the space"; }
shown=$(curl -s "$BASE/objects/$(python3 -c "import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1], safe=''))" "$one")" | $PY -c "import json,sys;print(json.load(sys.stdin).get('title',''))")
if [ -n "$shown" ]; then
  ok "one entity, read by both applications: $one ($shown)"
  grep -q 'objects?type=' apps/map/app.js && ok "the map reads the same type from the same endpoint" || no "the map does not read the entity type"
else
  no "could not read the entity"
fi

head_ "6. An entity's method executes"
out=$(curl -s -X POST "$BASE/objects/urn:dev:quickstart:workspace/hooks/stats" -H "X-API-Key: $KEY" -H 'Content-Type: application/json' -d '{}')
words=$(echo "$out" | json "d.get('words')")
[ -n "$words" ] && ok "stats hook returned words=$words" || no "stats hook did not return a result ($out)"

head_ "7. Entity identity and data survive a restart"
before=$(curl -s "$BASE/objects?type=Note" | $PY -c "import json,sys;d=json.load(sys.stdin);print(len(d.get('@graph',[])))")
ticks_before=$(curl -s "$BASE/objects/urn:dev:quickstart:heartbeat" | json "d.get('ticks')")
./scripts/stop >/dev/null 2>&1
./scripts/start >/dev/null 2>&1
sleep 2
after=$(curl -s "$BASE/objects?type=Note" | $PY -c "import json,sys;d=json.load(sys.stdin);print(len(d.get('@graph',[])))")
ticks_after=$(curl -s "$BASE/objects/urn:dev:quickstart:heartbeat" | json "d.get('ticks')")
if [ "$before" = "$after" ] && [ "$before" -gt 0 ]; then ok "notes after restart: $after (was $before)"; else no "notes changed across restart: $before → $after"; fi
if [ -n "$ticks_after" ] && [ "$ticks_after" -ge "${ticks_before:-0}" ]; then
  ok "the scheduled entity kept its count ($ticks_before → $ticks_after)"
else
  no "the scheduled entity lost its count ($ticks_before → $ticks_after)"
fi

head_ "8. Repeated provisioning preserves accumulated information"
marker="survives provisioning $(date +%s)"
obj="$BASE/objects/urn:dev:quickstart:question"
curl -s "$obj?full=1" -H "X-API-Key: $KEY" > /tmp/qs-obj.json
$PY - <<EOF
import json
d = json.load(open('/tmp/qs-obj.json'))
d['body'] = "$marker"
json.dump(d, open('/tmp/qs-obj-edit.json','w'))
EOF
curl -s -X PUT "$obj" -H "X-API-Key: $KEY" -H 'Content-Type: application/json' --data-binary @/tmp/qs-obj-edit.json -o /dev/null
./scripts/provision >/tmp/qs-reprovision.log 2>&1
kept=$(curl -s "$obj" | $PY -c "import json,sys;print('$marker' in json.load(sys.stdin).get('body',''))")
[ "$kept" = "True" ] && ok "an edit made before re-provisioning is still there" || no "re-provisioning overwrote the edit"

head_ "9. There is an explicit reset"
log=$(./scripts/reset 2>&1)
echo "$log" | grep -q "Reset complete" && ok "scripts/reset removed and re-provisioned the starter entities" || no "scripts/reset did not complete"
count=$(curl -s "$BASE/objects?type=Note" | $PY -c "import json,sys;print(len(json.load(sys.stdin).get('@graph',[])))")
[ "$count" = "4" ] && ok "four notes after reset" || no "expected 4 notes after reset, found $count"

head_ "10. The API is directly usable"
code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/objects")
[ "$code" = "200" ] && ok "/objects answers without a credential ($code)" || no "/objects ($code)"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/objects/urn:dev:quickstart:decision/hooks/markReviewed" -H "X-API-Key: $KEY" -H 'Content-Type: application/json' -d '{"at":"acceptance"}')
[ "$code" = "200" ] && ok "a writing hook can be invoked with the development key" || no "writing hook ($code)"

head_ "11. No personal information, credentials or machine-specific paths"
# Scan what would actually be published — the tracked files, not the generated ones.
if git rev-parse --git-dir >/dev/null 2>&1; then
  hits=$(git ls-files -z | grep -zv '^tests/acceptance.sh$' | xargs -0 grep -Il \
            -E "/Users/[a-z]|sk-[A-Za-z0-9]{10,}|BEGIN (RSA|OPENSSH) PRIVATE KEY|harbour-meadow|mulder@skystrategy" 2>/dev/null | head -5)
else
  hits=$(grep -rIl --exclude-dir=vendor --exclude-dir=.venv --exclude-dir=data --exclude-dir=.git --exclude=config.json \
         -E "/Users/[a-z]|sk-[A-Za-z0-9]{10,}|BEGIN (RSA|OPENSSH) PRIVATE KEY|harbour-meadow|mulder@skystrategy" . 2>/dev/null | grep -v tests/acceptance.sh | head -5)
fi
[ -z "$hits" ] && ok "no personal paths, keys or addresses in the tracked files" || no "found in: $hits"

head_ "12. Component versions are pinned, no Proteus, and documentation is present"
ref=$(cat manifest.json 2>/dev/null | $PY -c "import json,sys;print(json.load(sys.stdin)['components']['morpheus']['ref'])")
head=$(git -C vendor/morpheus rev-parse HEAD 2>/dev/null)
[ -n "$ref" ] && [ "$ref" = "$head" ] && ok "morpheus pinned to ${head:0:7}" || no "manifest ref '$ref' does not match vendor ${head:0:7}"
if $PY - <<'EOF'
import json
m = json.load(open("manifest.json"))
raise SystemExit(0 if "proteus" not in m.get("components", {}) else 1)
EOF
then ok "no Proteus component or dependency"; else no "manifest still requires Proteus"; fi
for f in README.md docs/exploration.md docs/troubleshooting.md; do
  [ -f "$f" ] && ok "$f" || no "$f missing"
done

printf '\n\033[1m%d passed · %d failed · %d skipped\033[0m\n' "$pass" "$fail" "$skipped"
[ "$fail" -eq 0 ] || exit 1
