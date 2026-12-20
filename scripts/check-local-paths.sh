#!/bin/sh

case "${1-}" in
  --cached) set -- --cached ;;
  "") set -- ;;
  *) echo "Usage: sh scripts/check-local-paths.sh [--cached]" >&2; exit 2 ;;
esac

pattern='[A-Za-z](:|%3a)([/\\]|%2f|%5c)+Users([/\\]|%2f|%5c)+'

scan() {
  if [ "$#" -eq 0 ]; then
    git grep -I -l -i -E -e "$pattern" HEAD --
  else
    git grep --cached -I -l -i -E -e "$pattern" --
  fi
}

if scan "$@"; then
  echo "Windows user-directory paths found in the files listed above. Use an environment variable or a relative path." >&2
  exit 1
else
  status=$?
  if [ "$status" -ne 1 ]; then exit "$status"; fi
fi
