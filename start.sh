#!/usr/bin/env bash
# Container entry point for Hugging Face Spaces.
#
# Runs the gated Space with the existing App 5 OAuth grant as its sole credential.
set -euo pipefail

configure_spotify() {
  local client_id="${APP5_CLIENT_ID:?Set the App 5 client ID in the Space secrets}"
  local client_secret="${APP5_CLIENT_SECRET:?Set the App 5 client secret in the Space secrets}"
  local cache_json="${APP5_SPOTIPY_CACHE_JSON:?Set the matching App 5 OAuth cache in the Space secrets}"
  local cache_path="${APP5_SPOTIPY_CACHE_PATH:-spotify_manager/auth/spotipy_token_cache_app5.json}"
  local credential

  mkdir -p "$(dirname "${cache_path}")"
  # mktemp opens the cache with mode 600. Publish it only after the write succeeds.
  local temporary_cache
  temporary_cache="$(mktemp "${cache_path}.XXXXXX")"
  trap 'rm -f -- "${temporary_cache}"' EXIT
  printf '%s' "${cache_json}" > "${temporary_cache}"
  mv -f -- "${temporary_cache}" "${cache_path}"
  trap - EXIT

  # Pydantic reads credentials case-insensitively. Clear old aliases as well as
  # the alternate sets so the web process receives exactly one client.
  shopt -s nocasematch
  while IFS= read -r credential; do
    case "${credential}" in
      SPOTIPY_CLIENT_ID|SPOTIPY_CLIENT_SECRET|SPOTIPY_CACHE_PATH|SPOTIPY_CACHE_JSON|\
      APP[5-8]_CLIENT_ID|APP[5-8]_CLIENT_SECRET|APP[5-8]_SPOTIPY_CACHE_PATH|APP[5-8]_SPOTIPY_CACHE_JSON)
        unset "${credential}"
        ;;
    esac
  done < <(compgen -e)
  shopt -u nocasematch

  export SPOTIPY_CLIENT_ID="${client_id}"
  export SPOTIPY_CLIENT_SECRET="${client_secret}"
  export SPOTIPY_CACHE_PATH="${cache_path}"
  echo "start.sh: seeded sole Spotify token cache for app5"
}

configure_spotify

if [ -z "${APP_PASSWORD:-}" ]; then
  echo "start.sh: WARNING — APP_PASSWORD is not set; the password gate is DISABLED."
fi

exec uvicorn spotify_manager.web:app --host 0.0.0.0 --port "${PORT:-7860}"
