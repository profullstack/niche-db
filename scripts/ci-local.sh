#!/usr/bin/env bash
#
# The steps of .github/workflows/ci.yml, on this machine.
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
# RAM, removed on the way out whatever happens. Needs docker, bun and python3.
#
# Keep it in step with ci.yml: a step added there and not here is a step the
# local gate does not run.
set -euo pipefail
cd "$(dirname "$0")/.."

pg="nichedb-ci-pg-$$"
redis="nichedb-ci-redis-$$"
cleanup() { docker rm -f "$pg" "$redis" >/dev/null 2>&1 || true; }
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

step "bun test"
DATABASE_URL=postgres://unused:unused@localhost:5432/unused \
  MIGRATION_TEST_DATABASE_URL="postgres://postgres@127.0.0.1:${pg_port}/postgres" \
  REDIS_TEST_URL="redis://127.0.0.1:${redis_port}" \
  SITE_URL=http://localhost:3000 \
  bun test

step "the local gate passed"
