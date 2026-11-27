#!/bin/bash
# The whole of MAIA on this Mac, built and wired as it runs in the cloud: the EU dashboard's container (nginx + the Auth0 login,
# with maia-fe's chat panel and /api/ route) in front of maia-be's container, reading the local maia-db (Podman, port 5433).
# The real login: the "EU dashboard" Auth0 app already accepts http://localhost:8080 (hosting/auth0/provision.py, the dev address);
# its settings are hosting/login/.env. An eu-admin account sees the Admin view. Questions are real (OpenAI, maia-be/.env's key):
# a few cents each.
#   bash run_local.sh [start]   build both images and start them: http://localhost:8080
#   bash run_local.sh stop      stop and remove both containers (the database keeps running: maia-db/local_db.sh stop)
#   bash run_local.sh logs      the last lines of both
# The question log (the Admin view) lives in the Podman volume maia-usage: it survives restarts and rebuilds.
# A change in maia-be's code or maia-fe's nginx route: start again (rebuilds). A change in the panel (maia-fe/panel): rebuild the
# dashboard page first (cd EU_TPD_dashboard/2_dashboard && python3 build_map.py), then start again.
set -euo pipefail
MAIA="$(cd "$(dirname "$0")/.." && pwd)"
EU="$(cd "$MAIA/../EU_TPD_dashboard" && pwd)"
P="podman --connection maia"
BE=maia-be-local
FE=eu-dashboard-local

case "${1:-start}" in
  start)
    test -f "$MAIA/maia-be/.env" || { echo "maia-be/.env is missing (the OpenAI key and models)"; exit 1; }
    test -f "$EU/hosting/login/.env" || { echo "EU_TPD_dashboard/hosting/login/.env is missing: hosting/auth0/provision.py writes it"; exit 1; }
    bash "$MAIA/maia-db/local_db.sh" start
    # the page must carry the chat panel; the image takes maia-fe's route (build_map.py copies it on a full build: here too)
    grep -q pgChat "$EU/hosting/site/index.html" || { echo "The dashboard page has no chat panel: cd EU_TPD_dashboard/2_dashboard && python3 build_map.py"; exit 1; }
    for f in "$MAIA"/maia-fe/panel/*; do
      [ "$f" -nt "$EU/hosting/site/index.html" ] && echo "NOTE: $(basename "$f") is newer than the dashboard page; to see the change: cd EU_TPD_dashboard/2_dashboard && python3 build_map.py"
    done
    mkdir -p "$EU/hosting/nginx/maia"
    cp "$MAIA/maia-fe/nginx/maia-api.conf.template" "$MAIA/maia-fe/nginx/06-maia.envsh" "$EU/hosting/nginx/maia/"
    echo "building maia-be and the dashboard ..."
    $P build -q -t maia-be:local "$MAIA/maia-be" >/dev/null
    $P build -q -t eu-dashboard:local "$EU/hosting" >/dev/null
    $P rm -f "$BE" "$FE" >/dev/null 2>&1 || true
    # the settings go in through private env files (never on a command line, where other programs could read them)
    T="$(mktemp -d)"; chmod 700 "$T"; trap 'rm -rf "$T"' EXIT
    SESSION_LINE="$(grep '^SESSION_SECRET=' "$EU/hosting/login/.env")"
    { grep -v -E '^(MAIA_DATABASE_URL|SESSION_SECRET)=' "$MAIA/maia-be/.env"
      echo "$SESSION_LINE"
      echo "MAIA_DATABASE_URL=postgresql://maia_read:local-read@host.containers.internal:5433/maia"
      echo "MAIA_REQUIRE_LOGIN=1"
      echo "USAGE_DIR=/opt/maia/usage"; } > "$T/be.env"
    { grep -v -E '^(AUTH0_ALLOWED_ROLES|AUTH_BASE_URL|MAIA_BE_URL)=' "$EU/hosting/login/.env"
      echo "AUTH0_ALLOWED_ROLES=eu-admin,eu-user"
      echo "AUTH_BASE_URL=http://localhost:8080"
      echo "MAIA_BE_URL=http://host.containers.internal:18080"; } > "$T/fe.env"
    # the question log and the "Missed something?" reports (the Admin view) in a volume, so they survive a restart (:U gives it to
    # the container's user); in the cloud it is the private bucket <project>-maia-usage
    $P run -d --name "$BE" -p 18080:8080 --env-file "$T/be.env" -v maia-usage:/opt/maia/usage:U maia-be:local >/dev/null
    $P run -d --name "$FE" -p 8080:8080 --env-file "$T/fe.env" eu-dashboard:local >/dev/null
    for _ in $(seq 1 90); do curl -fsS localhost:18080/api/health >/dev/null 2>&1 && curl -fsS localhost:8080/healthz >/dev/null 2>&1 && break; sleep 2; done
    curl -fsS localhost:18080/api/health >/dev/null 2>&1 || { echo "maia-be did not start:"; $P logs --tail 20 "$BE"; exit 1; }
    curl -fsS localhost:8080/healthz >/dev/null 2>&1 || { echo "the dashboard did not start:"; $P logs --tail 20 "$FE"; exit 1; }
    echo
    echo "MAIA is running: http://localhost:8080 (log in with your EU dashboard account; the chat is the Ask tab)"
    echo "Stop: bash run_local.sh stop";;
  stop) $P rm -f "$BE" "$FE" >/dev/null 2>&1 || true; echo "stopped (the database still runs: bash ../maia-db/local_db.sh stop)";;
  logs) for c in "$BE" "$FE"; do echo "== $c"; $P logs --tail 30 "$c" 2>&1; done;;
  *) echo "usage: bash run_local.sh start|stop|logs"; exit 1;;
esac
