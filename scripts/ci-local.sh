#!/usr/bin/env bash
#
# The steps of .github/workflows/ci.yml and the credential gate of
# threatcrush-scan.yml, on this machine.
#
# For when GitHub will not run them: twice the org's Actions jobs have been
# refused before their first step ("your account is locked due to a billing
# issue"), which leaves every check red with nothing tested. Run through
# gh-local-gate (profullstack/cli-tools) the result lands on the commit as a
# `local-gate` status, which gh-prs-merge accepts in place of the refused
# checks:
#
#   gh-local-gate -- scripts/ci-local.sh
#
# Same services as the workflow (Postgres 17, Redis 7), each in a throwaway
# container bound to localhost on a free port, capped in memory, its data in
# RAM, removed on the way out whatever happens. Needs docker, bun, python3 and
# threatcrush.
#
# Keep it in step with ci.yml and threatcrush-scan.yml: a step added there and
# not here is a step the local gate does not run.
set -euo pipefail
cd "$(dirname "$0")/.."

pg="nichedb-ci-pg-$$"
redis="nichedb-ci-redis-$$"
work=""
cleanup() {
  docker rm -f "$pg" "$redis" >/dev/null 2>&1 || true
  [ -n "$work" ] && rm -rf "$work"
}
trap cleanup EXIT

step() { printf '\n===> %s\n' "$*"; }

step "services"
docker run -d --rm --name "$pg" --memory 512m \
  --tmpfs /var/lib/postgresql/data:size=400m \
  -e POSTGRES_HOST_AUTH_METHOD=trust -p 127.0.0.1::5432 postgres:17-alpine >/dev/null
docker run -d --rm --name "$redis" --memory 128m -p 127.0.0.1::6379 redis:7-alpine >/dev/null
pg_port=$(docker port "$pg" 5432/tcp | head -1 | sed 's/.*://')
redis_port=$(docker port "$redis" 6379/tcp | head -1 | sed 's/.*://')
for _ in $(seq 1 60); do
  docker exec "$pg" pg_isready -q 2>/dev/null && break
  sleep 1
done
# pg_isready answers during the image's first-run restart; give it the moment that takes.
sleep 2
docker exec "$pg" pg_isready -q
[ "$(docker exec "$redis" redis-cli ping)" = PONG ]

# The workflow runs a plain `bun install`. Frozen here, because a plain one
# rewrites bun.lock with the workspace versions and the gate must leave the
# tree as it found it: the status it earns is about this commit.
step "bun install"
bun install --frozen-lockfile

step "bun run lint"
bun run lint

step "python3 test/police-source-discovery.test.py"
python3 test/police-source-discovery.test.py

# The workflow's placeholder database URL carries a made-up user and password.
# Not here: nothing connects to it, and the scan below reads a URL with a
# password in it as a credential, wherever it is written, a comment included.
# It failed this script on its own text twice.
step "bun test"
DATABASE_URL=postgres://localhost:5432/unused \
  MIGRATION_TEST_DATABASE_URL="postgres://postgres@127.0.0.1:${pg_port}/postgres" \
  REDIS_TEST_URL="redis://127.0.0.1:${redis_port}" \
  SITE_URL=http://localhost:3000 \
  bun test

# .github/workflows/threatcrush-scan.yml, the part of it that decides: a
# credential in a file this branch changes fails the gate, and so does a dotenv
# file that is not a template. Findings elsewhere in the tree are a backlog and
# not this change's doing, as in the workflow.
step "threatcrush scan: credentials in the files this branch changes"
command -v threatcrush >/dev/null || {
  echo "threatcrush is not installed, so the scan cannot run: npm i -g @profullstack/threatcrush" >&2
  exit 1
}
mkdir -p "${XDG_CACHE_HOME:-$HOME/.cache}"
work=$(mktemp -d "${XDG_CACHE_HOME:-$HOME/.cache}/nichedb-ci-local.XXXXXX")
git fetch -q origin main 2>/dev/null || true
base=$(git merge-base origin/main HEAD)
git diff --name-only "$base" HEAD > "$work/changed.txt"
threatcrush scan . --format sarif --output "$work/scan.sarif" >/dev/null
[ -s "$work/scan.sarif" ] || { echo "threatcrush wrote no report: nothing was scanned" >&2; exit 1; }
python3 - "$work/scan.sarif" "$work/changed.txt" <<'PY'
import json, os, re, sys

results = json.load(open(sys.argv[1]))["runs"][0]["results"]
changed = {l.strip() for l in open(sys.argv[2]) if l.strip() and os.path.isfile(l.strip())}
TEMPLATE = re.compile(r"\.(example|sample|template|dist|defaults|schema)(\.|$)", re.I)
problems = []
for path in sorted(changed):
    name = os.path.basename(path)
    if not TEMPLATE.search(name) and (name == ".env" or name.startswith(".env.") or name.endswith(".env")):
        problems.append(f"{path}: a dotenv file is committed; secrets belong in the vault")
for r in results:
    if not r.get("ruleId", "").startswith("secret-") or r.get("level") != "error":
        continue
    where = (r.get("locations") or [{}])[0].get("physicalLocation", {})
    path = os.path.normpath(where.get("artifactLocation", {}).get("uri", ""))
    if path in changed:
        problems.append(f"{path}:{where.get('region', {}).get('startLine', 1)}: {r['ruleId']}")
for line in problems:
    print(line, file=sys.stderr)
if problems:
    sys.exit(f"{len(problems)} credential finding(s) in files this branch changes: remove them AND rotate them")
print(f"no credentials in {len(changed)} changed file(s); {len(results)} finding(s) in the whole tree")
PY

step "the local gate passed"
