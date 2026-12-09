#!/bin/bash
# The whole of MAIA on this Mac, built and wired as it runs in the cloud: the EU dashboard's container (nginx + the Auth0 login,
# with maia-fe's chat panel and /api/ route) in front of maia-be's container, reading the local maia-db (Podman, port 5433).
# The real login: the "EU dashboard" Auth0 app already accepts http://localhost:8080 (hosting/auth0/provision.py, the dev address);
# its settings are hosting/login/.env. An eu-admin account sees the Admin view. Questions are real (OpenAI, maia-be/.env's key):
# a few cents each.
# The three stages (4 Dec 2026): DEV = branch dev in maia-be-dev / maia-fe-dev; TEST = this pod, built from the maia-be and maia-fe
# next to this script (run maia-fe-dev/run_local.sh to test dev); PROD = master in maia-be / maia-fe, deployed to Cloud Run after
# the test passed (dev merged into master). A release is saved from prod: bash maia-fe/run_local.sh save.
#   bash run_local.sh [start]   build both images and start them: http://localhost:8080
#   bash run_local.sh start v1.0   start a saved release's images (no build), e.g. after restore.sh
#   bash run_local.sh save [v1.0]  save a release in ~/maia-releases/<version>/: both images (tar), the database dump (only when
#                                  the data changed since the last release), release.json (commits, migrations, row counts) and
#                                  restore.sh; local git tags maia-<version> on the maia repos (you push them). Next number by itself
#   bash run_local.sh stop      stop and remove both containers (the database keeps running: maia-db/local_db.sh stop)
#   bash run_local.sh logs      the last lines of both
# The question log (the Admin view) lives in the Podman volume maia-usage: it survives restarts and rebuilds.
# A change in maia-be's code or maia-fe's nginx route: start again (rebuilds). A change in the panel (maia-fe/panel): rebuild the
# dashboard page with this folder's panel first (cd EU_TPD_dashboard/2_dashboard && MAIA_FE=<this folder> python3 build_map.py;
# start says so when the page carries another panel), then start again.
set -euo pipefail
FE_DIR="$(cd "$(dirname "$0")" && pwd)"                       # maia-fe-dev (test the dev branch) or maia-fe (prod)
MAIA="$(dirname "$FE_DIR")"
BE_DIR="$MAIA/$(basename "$FE_DIR" | sed 's/maia-fe/maia-be/')"   # its maia-be: maia-be-dev or maia-be
EU="$(cd "$MAIA/../EU_TPD_dashboard" && pwd)"
P="podman --connection maia"
BE=maia-be-test
FE=eu-dashboard-test

REL="$HOME/maia-releases"
build() {
    # the page must carry the chat panel; the image takes maia-fe's route (build_map.py copies it on a full build: here too)
    # (4 Dec 2026: the page is shared by test and prod, so it must carry THIS folder's panel, word for word; a date check told dev
    # and master apart only by which was edited last)
    python3 -c 'import sys; page = open(sys.argv[1], encoding="utf-8").read(); sys.exit(not all(open(f, encoding="utf-8").read() in page for f in sys.argv[2:]))' \
      "$EU/hosting/site/index.html" "$FE_DIR"/panel/panel.{js,css,html} || {
      echo "The dashboard page doesn't carry the chat panel of $FE_DIR. Build it first:"
      echo "  cd \"$EU/2_dashboard\" && MAIA_FE=\"$FE_DIR\" python3 build_map.py"; exit 1; }
    mkdir -p "$EU/hosting/nginx/maia"
    cp "$FE_DIR/nginx/maia-api.conf.template" "$FE_DIR/nginx/06-maia.envsh" "$EU/hosting/nginx/maia/"
    echo "building $(basename "$BE_DIR") ($(git -C "$BE_DIR" rev-parse --abbrev-ref HEAD) $(git -C "$BE_DIR" rev-parse --short HEAD)) and the dashboard with $(basename "$FE_DIR")'s panel ..."
    $P build -q -t maia-be:test "$BE_DIR" >/dev/null
    $P build -q -t eu-dashboard:test "$EU/hosting" >/dev/null
}

case "${1:-start}" in
  start)
    TAG="${2:-test}"
    test -f "$BE_DIR/.env" || { echo "$BE_DIR/.env is missing (the OpenAI key and models)"; exit 1; }
    test -f "$EU/hosting/login/.env" || { echo "EU_TPD_dashboard/hosting/login/.env is missing: hosting/auth0/provision.py writes it"; exit 1; }
    bash "$MAIA/maia-db/local_db.sh" start
    # the Podman machine's clock falls behind while the Mac sleeps (40 min, 30 Nov): Auth0's login token then looks issued in the
    # future and every login fails ("The token is not yet valid (iat)"). Set it from the Mac's clock on every start
    podman machine ssh maia "sudo date -u -s '$(date -u '+%Y-%m-%d %H:%M:%S')'" >/dev/null 2>&1 || echo "NOTE: couldn't set the Podman machine's clock"
    if [ "$TAG" = test ]; then build; else
      $P image exists "maia-be:$TAG" && $P image exists "eu-dashboard:$TAG" || { echo "release $TAG's images aren't loaded: bash $REL/$TAG/restore.sh"; exit 1; }
      echo "starting release $TAG (saved images, no build)"
    fi
    $P rm -f "$BE" "$FE" maia-be-local eu-dashboard-local >/dev/null 2>&1 || true   # (the pod's names before 4 Dec 2026)
    # the settings go in through private env files (never on a command line, where other programs could read them)
    T="$(mktemp -d)"; chmod 700 "$T"; trap 'rm -rf "$T"' EXIT
    SESSION_LINE="$(grep '^SESSION_SECRET=' "$EU/hosting/login/.env")"
    { grep -v -E '^(MAIA_DATABASE_URL|SESSION_SECRET)=' "$BE_DIR/.env"
      echo "$SESSION_LINE"
      echo "MAIA_DATABASE_URL=postgresql://maia_read:local-read@host.containers.internal:5433/maia"
      echo "MAIA_REQUIRE_LOGIN=1"
      echo "MAIA_ROLES=${MAIA_ROLES-eu-admin}"   # as deployed while MAIA is closed: the admins only (MAIA_ROLES= opens it)
      echo "USAGE_DIR=/opt/maia/usage"; } > "$T/be.env"
    { grep -v -E '^(AUTH0_ALLOWED_ROLES|AUTH0_ADMIN_ROLE|AUTH_BASE_URL|MAIA_BE_URL)=' "$EU/hosting/login/.env"
      echo "AUTH0_ALLOWED_ROLES=eu-admin,eu-user"
      echo "AUTH0_ADMIN_ROLE=eu-admin"   # as deployed (hosting/deploy_cloudrun.sh); the login service's default is KAI's kai-admin, so
                                         # without it nobody was an admin in the pod: no Admin link (7 Dec 2026)
      echo "AUTH_BASE_URL=http://localhost:8080"
      echo "MAIA_BE_URL=http://host.containers.internal:18080"; } > "$T/fe.env"
    # the question log and the "Missed something?" reports (the Admin view) in a volume, so they survive a restart (:U gives it to
    # the container's user); in the cloud it is the private bucket <project>-maia-usage
    $P run -d --name "$BE" -p 18080:8080 --env-file "$T/be.env" -v maia-usage:/opt/maia/usage:U "maia-be:$TAG" >/dev/null
    $P run -d --name "$FE" -p 8080:8080 --env-file "$T/fe.env" "eu-dashboard:$TAG" >/dev/null
    for _ in $(seq 1 90); do curl -fsS localhost:18080/api/health >/dev/null 2>&1 && curl -fsS localhost:8080/healthz >/dev/null 2>&1 && break; sleep 2; done
    curl -fsS localhost:18080/api/health >/dev/null 2>&1 || { echo "maia-be did not start:"; $P logs --tail 20 "$BE"; exit 1; }
    curl -fsS localhost:8080/healthz >/dev/null 2>&1 || { echo "the dashboard did not start:"; $P logs --tail 20 "$FE"; exit 1; }
    echo
    echo "MAIA is running: http://localhost:8080 (log in with your EU dashboard account; the chat is the MAIA tab)"
    echo "Stop: bash run_local.sh stop";;
  stop) $P rm -f "$BE" "$FE" >/dev/null 2>&1 || true; echo "stopped (the database still runs: bash ../maia-db/local_db.sh stop)";;
  save)
    # a release is what prod runs: saved from master's folders (the record names maia-be and maia-fe's commits)
    [ "$(git -C "$FE_DIR" rev-parse --abbrev-ref HEAD)" = master ] && [ "$(git -C "$BE_DIR" rev-parse --abbrev-ref HEAD)" = master ] || {
      echo "a release is saved from prod (master), after dev is merged: bash \"$MAIA/maia-fe/run_local.sh\" save (nothing saved)"; exit 1; }
    mkdir -p "$REL"
    LAST="$(ls "$REL" 2>/dev/null | grep -E '^v[0-9]+\.[0-9]+$' | sort -V | tail -1 || true)"
    if [ -n "${2:-}" ]; then V="$2"; elif [ -z "$LAST" ]; then V=v1.0; else V="v${LAST#v}"; V="v${V#v}"; MAJ="${V%%.*}"; MIN="${V##*.}"; V="$MAJ.$((MIN + 1))"; fi
    [[ "$V" =~ ^v[0-9]+\.[0-9]+$ ]] || { echo "a version looks like v1.0"; exit 1; }
    [ -e "$REL/$V" ] && { echo "$REL/$V exists already: give the next version (nothing saved)"; exit 1; }
    DIRTY=""
    for r in maia-db maia-ingest maia-be maia-fe; do [ -n "$(git -C "$MAIA/$r" status --porcelain)" ] && DIRTY="$DIRTY $r"; done
    # the dashboard image is built from EU_TPD_dashboard's working tree, and release.json records its commit: they must match
    [ -n "$(git -C "$EU" status --porcelain)" ] && DIRTY="$DIRTY EU_TPD_dashboard"
    [ -n "$DIRTY" ] && [ "${ALLOW_UNCOMMITTED:-}" != 1 ] && { echo "uncommitted changes in:$DIRTY. Commit first (a release must be traceable); nothing saved"; exit 1; }
    build
    D="$REL/$V"; mkdir -p "$D"
    $P tag maia-be:test "maia-be:$V"; $P tag eu-dashboard:test "eu-dashboard:$V"
    echo "saving the images ..."; $P save -o "$D/images.tar" "maia-be:$V" "eu-dashboard:$V"
    PG=/opt/homebrew/opt/libpq/bin; export PGPASSWORD=maia-local
    # the data's fingerprint: migrations + every table's rows + vectors; the same as the last release -> its dump is reused
    FP="$($PG/psql -h localhost -p 5433 -U postgres -d maia -Atc "SELECT md5(string_agg(x, '|' ORDER BY x)) FROM (
          SELECT 'm' || max(name) AS x FROM schema_migrations UNION ALL
          SELECT relname || '=' || n_live_tup FROM pg_stat_user_tables WHERE schemaname = 'public' UNION ALL
          SELECT 'ingest' || coalesce(max(run_id), 0)::text FROM ingest_runs) s")"
    PREV_DUMP=""
    [ -n "$LAST" ] && [ -f "$REL/$LAST/release.json" ] && grep -q "\"data_fingerprint\": \"$FP\"" "$REL/$LAST/release.json" && \
      PREV_DUMP="$(grep -o '"dump": "[^"]*"' "$REL/$LAST/release.json" | cut -d'"' -f4)"
    if [ -n "$PREV_DUMP" ]; then DUMP="$PREV_DUMP"; echo "data unchanged since $LAST: its dump is reused ($DUMP)"
    else DUMP="$D/db"; echo "dumping the database (~40 GB, ~20-30 min) ..."; $PG/pg_dump -h localhost -p 5433 -U postgres -d maia -Fd -j 4 -Z 1 -f "$DUMP"; fi
    "$MAIA/.venv/bin/python" - "$D" "$V" "$MAIA" "$EU" "$DUMP" "$FP" <<'PY'
import json, subprocess, sys, datetime, os, psycopg
d, v, maia, eu, dump, fp = sys.argv[1:]
git = lambda repo, *a: subprocess.run(["git", "-C", repo, *a], capture_output=True, text=True).stdout.strip()
c = psycopg.connect("postgresql://postgres:maia-local@localhost:5433/maia")
rec = {"version": v, "saved": datetime.datetime.now().isoformat(timespec="seconds"),
       "commits": {r: git(os.path.join(maia, r), "rev-parse", "--short", "HEAD") for r in ("maia-db", "maia-ingest", "maia-be", "maia-fe")}
                  | {"EU_TPD_dashboard": git(eu, "rev-parse", "--short", "HEAD")},
       "dashboard_version": git(eu, "describe", "--tags", "--always"),
       "migrations": [r[0] for r in c.execute("SELECT name FROM schema_migrations ORDER BY name")],   # (maia-db/migrate.py: name, checksum)
       "rows": dict(c.execute("SELECT relname, n_live_tup FROM pg_stat_user_tables WHERE schemaname = 'public' ORDER BY relname").fetchall()),
       "images": ["maia-be:" + v, "eu-dashboard:" + v], "images_file": os.path.join(d, "images.tar"),
       "dump": dump, "data_fingerprint": fp}
json.dump(rec, open(os.path.join(d, "release.json"), "w"), indent=1)
print("release record:", os.path.join(d, "release.json"))
PY
    cat > "$D/restore.sh" <<RESTORE
#!/bin/bash
# Start MAIA $V again on this Mac: load its images, then run it against the local maia-db (bash run_local.sh start $V).
# The data of this release: $DUMP. To put it back into an EMPTY local database (it replaces nothing by itself):
#   createdb + pg_restore -h localhost -p 5433 -U postgres -d <db> -j 4 "$DUMP"   (see maia-db/load_to_cloud.sh for the flags)
set -e
podman --connection maia load -i "$D/images.tar"
bash "$MAIA/maia-fe/run_local.sh" start $V
RESTORE
    chmod +x "$D/restore.sh"
    for r in maia-db maia-ingest maia-be maia-fe; do git -C "$MAIA/$r" tag -a "maia-$V" -m "MAIA $V (release record $D/release.json)" 2>/dev/null || true; done
    echo; echo "MAIA $V saved in $D ($(du -sh "$D" | cut -f1); the dump: $DUMP)"
    echo "Start it later: bash $D/restore.sh   ·   push the tags: for r in maia-db maia-ingest maia-be maia-fe; do git -C \"$MAIA/\$r\" push origin maia-$V; done"
    OLD="$(ls -d "$REL"/v*/db 2>/dev/null | grep -v "$D/db" || true)"
    if [ -n "$OLD" ]; then echo "older dumps (nothing is deleted; keep the last 2):"; du -sh $OLD; fi   # (as "[ ] && …" with none, the save ended with 1)
    ;;
  logs) for c in "$BE" "$FE"; do echo "== $c"; $P logs --tail 30 "$c" 2>&1; done;;
  *) echo "usage: bash run_local.sh start [version]|stop|logs|save [version]"; exit 1;;
esac
