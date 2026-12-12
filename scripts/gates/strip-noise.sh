#!/bin/bash
# Gates only: starts a browser child process without the noise switch, to find which change a checker reacts to.
args=()
for a in "$@"; do
  case "$a" in
    --fingerprint-noise|--fingerprint-noise=*) ;;
    *) args+=("$a") ;;
  esac
done
exec "${args[@]}"
