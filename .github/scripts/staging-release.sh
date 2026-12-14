#!/usr/bin/env bash
# Trusted successful push CI only; source after validating the required inputs.
fresh() {
  [[ "$RELEASE_SHA" =~ ^[0-9a-f]{40}$ && "$CI_RUN_ID" =~ ^[0-9]+$ ]]
  test "$(git rev-parse HEAD)" = "$RELEASE_SHA"
  test "$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/sprint-2-dev" --jq .object.sha)" = "$RELEASE_SHA" || {
    echo 'Superseded release; refusing to continue.' >&2; return 1;
  }
  gh api "repos/$GITHUB_REPOSITORY/actions/runs/$CI_RUN_ID" | jq -e \
    --arg sha "$RELEASE_SHA" --arg repo "$GITHUB_REPOSITORY" '
    .path == ".github/workflows/ci.yml" and .head_sha == $sha and
    .head_repository.full_name == $repo and .head_branch == "sprint-2-dev" and
    .event == "push" and .status == "completed" and .conclusion == "success"' > /dev/null
}
