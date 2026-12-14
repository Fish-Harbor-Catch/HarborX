#!/usr/bin/env bash
# Source this file after defining fresh(); no image is published on source.
publication_guard() {
  [[ "${PUBLIC_IMAGE_APPROVED_SHA:-}" == "$RELEASE_SHA" &&
     "${PUBLIC_IMAGE_REVIEWED_SHA:-}" == "$RELEASE_SHA" &&
     -n "${PUBLIC_IMAGE_REVIEW_REFERENCE:-}" ]] || {
    echo 'Public image blocked: exact-SHA team approval and secret/sensitive-content review reference required.' >&2
    return 1
  }
  local namespace
  namespace=$(printf '%s' "$GITHUB_REPOSITORY" | tr '[:upper:]' '[:lower:]')
  [[ "$GHCR_IMAGE" == "ghcr.io/$namespace" ]] || {
    echo 'GHCR image must belong to this repository namespace.' >&2; return 1;
  }
}
publish_image() {
  publication_guard
  test -n "${GITHUB_TOKEN:-}" || { echo 'GITHUB_TOKEN required for GHCR publishing.' >&2; return 1; }
  docker_config=$(mktemp -d "$RUNNER_TEMP/ghcr-auth.XXXXXX")
  anon_config=$(mktemp -d "$RUNNER_TEMP/ghcr-anonymous.XXXXXX")
  export DOCKER_CONFIG="$docker_config"
  printf '%s' "$GITHUB_TOKEN" | docker login ghcr.io --username "$GITHUB_ACTOR" --password-stdin >/dev/null
  tag="$GHCR_IMAGE:$RELEASE_SHA"
  docker build --platform linux/amd64 --file Dockerfile --tag "$tag" .
  fresh
  publication_guard
  docker push "$tag" > "$RUNNER_TEMP/ghcr-push.log"
  digest=$(sed -n 's/.*digest: \(sha256:[0-9a-f]\{64\}\).*/\1/p' "$RUNNER_TEMP/ghcr-push.log")
  [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || { echo 'No unique pushed digest; refusing deployment.' >&2; return 1; }
  image="$GHCR_IMAGE@$digest"
  # A private package must never silently require a long-lived Azure pull token.
  DOCKER_CONFIG="$anon_config" docker manifest inspect "$image" >/dev/null || {
    echo 'Anonymous GHCR pull failed. Team must review package visibility; repository visibility must not change.' >&2; return 1;
  }
}
cleanup_registry() {
  [[ -z "${docker_config:-}" ]] || rm -rf "$docker_config"
  [[ -z "${anon_config:-}" ]] || rm -rf "$anon_config"
}
