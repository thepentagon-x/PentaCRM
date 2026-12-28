#!/bin/sh
# Backup and restore of the database and the uploaded files. Runs in the "backup" container.
#   now | list | check NAME | restore NAME --yes | schedule
set -eu
umask 077
DIR=/backups

fail() {
  echo "$1" >&2
  exit 1
}

backup() {
  name=$(date -u +%Y%m%d-%H%M%S)
  # Written under another name first, so a half-finished backup is never mistaken for a good one.
  part="$DIR/.part-$name"
  mkdir -p "$part"
  pg_dump --format=custom --file="$part/database.dump"
  tar -czf "$part/uploads.tar.gz" -C /uploads .
  (cd "$part" && sha256sum database.dump uploads.tar.gz >SHA256SUMS)
  mv "$part" "$DIR/$name"
  check "$name"
  echo "Saved $name ($(du -sh "$DIR/$name" | cut -f1))"
  # Old backups go only after a new one succeeded.
  find "$DIR" -mindepth 1 -maxdepth 1 -type d -name '20*-*' -mtime "+${BACKUP_DAYS:-14}" -exec rm -rf {} +
  find "$DIR" -mindepth 1 -maxdepth 1 -type d -name '.part-*' -mtime +1 -exec rm -rf {} +
}

check() {
  echo "$1" | grep -Eq '^[0-9]{8}-[0-9]{6}$' || fail "Not a backup name: $1"
  [ -d "$DIR/$1" ] || fail "There is no backup named $1"
  (cd "$DIR/$1" && sha256sum -c -s SHA256SUMS) || fail "$1 is damaged"
  pg_restore --list "$DIR/$1/database.dump" >/dev/null || fail "$1 cannot be read"
  tar -tzf "$DIR/$1/uploads.tar.gz" >/dev/null || fail "The files in $1 cannot be read"
}

restore() {
  check "$1"
  [ "${2:-}" = "--yes" ] || fail "This replaces every record and file. Add --yes to go ahead."
  others=$(psql -Atc "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()")
  [ "$others" = "0" ] || fail "The database is in use. Stop api and worker first."
  # One transaction: it either becomes the backup completely or stays as it was.
  # Written out in full before anything is dropped, because psql would take a half-finished file as complete.
  sql=$(mktemp)
  trap 'rm -f "$sql"' EXIT
  pg_restore --no-owner --file="$sql" "$DIR/$1/database.dump" || fail "$1 cannot be read. Nothing was changed."
  PGOPTIONS='-c client_min_messages=warning' psql -q --single-transaction -v ON_ERROR_STOP=1 \
    -c 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;' -f "$sql" >/dev/null ||
    fail "The restore failed. Nothing was changed."
  # Files have random names that never repeat, so adding those of the backup is enough.
  tar -xzf "$DIR/$1/uploads.tar.gz" -C /uploads
  echo "Restored $1"
}

schedule() {
  echo "A backup is made every day at ${BACKUP_HOUR:-2}:00 UTC"
  trap 'exit 0' TERM INT
  while :; do
    now=$(date -u +%s)
    next=$((now / 86400 * 86400 + ${BACKUP_HOUR:-2} * 3600))
    [ "$next" -gt "$now" ] || next=$((next + 86400))
    sleep $((next - now)) &
    wait $!
    # In its own shell: a failed night is reported and the next one is tried all the same.
    sh "$0" now || echo "BACKUP FAILED" >&2
  done
}

case "${1:-}" in
  now) backup ;;
  list) ls -1 "$DIR" ;;
  check) check "${2:-}" && echo "$2 is complete" ;;
  restore) restore "${2:-}" "${3:-}" ;;
  schedule) schedule ;;
  *) fail "Use: now | list | check NAME | restore NAME --yes" ;;
esac
