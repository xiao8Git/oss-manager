#!/bin/bash
# Arguments are passed directly by the main process. Never invoke a command
# supplied by the release, never elevate privileges or alter quarantine flags.
set -u
parent=$1
target=$2
stage=$3
data=$4
candidate="$stage/CloudDock.app"
previous="$stage/previous.app"
[[ "$parent" =~ ^[0-9]+$ && "$target" == /*.app && "$stage" == /*/.clouddock-update-* ]] || exit 1
[[ "${stage%/*}" == "${target%/*}" && -d "$target" && ! -L "$target" && ! -L "$stage" ]] || exit 1
[[ -d "$candidate" && ! -L "$candidate" && ! -e "$previous" && ! -L "$previous" ]] || exit 1

launch() {
  if [[ -n "$data" ]]; then
    /usr/bin/open "$target" --args "--user-data-dir=$data"
  else
    /usr/bin/open "$target"
  fi
}

echo ready
read -r confirmation
[[ "$confirmation" == install ]] || exit 2
for ((i = 0; i < 600; i++)); do
  kill -0 "$parent" 2>/dev/null || break
  /bin/sleep 0.1
done
kill -0 "$parent" 2>/dev/null && exit 3
# Preserve the original bundle until Launch Services accepts the replacement.
if /bin/mv "$target" "$previous"; then
  if /bin/mv "$candidate" "$target"; then
    if launch; then
      /bin/rm -rf "$previous"
      /bin/rmdir "$stage"
      exit 0
    fi
    /bin/mv "$target" "$candidate" || exit 4
  fi
  /bin/mv "$previous" "$target" || exit 5
fi
launch
exit 6
