#!/bin/bash
# Puts the newest version of master online, once its checks on GitHub have passed. pentacrm-deploy.timer runs it.
#   deploy.sh        only when there is something new
#   deploy.sh now    again, also after a failure, such as when .env.production changed
# It only reads from GitHub, so the server needs no key for it. GitHub also built the images: building takes more memory
# than a server shared with other sites can spare.
set -euo pipefail
cd "$(dirname "$0")/../.."
state=.git/deploy
crm() { sudo docker compose --env-file .env.production -f infrastructure/docker/compose.prod.yml -f infrastructure/docker/compose.behind.yml "$@"; }

repo=$(git remote get-url origin | sed -E 's#^https://github.com/##; s#\.git$##')

checks() {
  curl -fsS -m 20 "https://api.github.com/repos/$repo/actions/workflows/ci.yml/runs?event=push&per_page=1&head_sha=$1" |
    python3 -c 'import json,sys; r=json.load(sys.stdin)["workflow_runs"]; print((r[0]["conclusion"] or "running") if r else "running")'
}

main() {
  mkdir -p "$state"
  exec 9>"$state/lock"
  flock -n 9 || { echo "Another run is busy"; exit 0; }
  git fetch -q origin master
  new=$(git rev-parse origin/master)
  if [ "${1:-}" != now ]; then
    # A version that failed is not tried again by itself. The next one is.
    [ "$new" != "$(cat "$state/done" 2>/dev/null)" ] && [ "$new" != "$(cat "$state/failed" 2>/dev/null)" ] || exit 0
  fi
  result=$(checks "$new")
  [ "$result" != running ] || { echo "Waiting for the checks of ${new:0:7}"; exit 0; }
  trap 'echo "$new" >"$state/failed"; echo "Not deployed: ${new:0:7}" >&2' ERR
  [ "$result" = success ] || { echo "The checks of ${new:0:7} ended with: $result" >&2; false; }
  [ "$(df --output=avail -BG . | tail -1 | tr -dc 0-9)" -ge 10 ] || { echo "Less than 10 GB of disk is free" >&2; false; }

  # Refuses when files were changed on the server. Changes belong on GitHub.
  git merge -q --ff-only origin/master
  # Fetched first, while the old version keeps running.
  for part in web api worker tools; do
    image="ghcr.io/${repo,,}:$part-$new"
    sudo docker pull -q "$image"
    sudo docker tag "$image" "pentacrm-$part:latest"
    # Without this second name, the clean-up below can remove the image once a newer one replaces it.
    sudo docker rmi "$image" >/dev/null
  done
  if [ -n "$(crm ps -q backup)" ]; then crm exec -T backup sh /backup.sh now; fi
  crm up -d --no-build --wait --wait-timeout 300
  port=$(sed -n 's/^HTTP_PORT=//p' .env.production)
  curl -fsS -m 20 --retry 5 --retry-all-errors -o /dev/null "http://127.0.0.1:${port:-8480}/login"
  echo "$new" >"$state/done"
  rm -f "$state/failed"
  # Earlier images of this project only. The other projects on the server are left alone.
  sudo docker image prune -f --filter label=com.docker.compose.project=pentacrm-prod >/dev/null
  echo "Online: ${new:0:7}"
}
# Read completely before it starts, because the update replaces this file.
main "$@"
exit
