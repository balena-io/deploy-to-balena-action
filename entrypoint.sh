#!/bin/sh

set -e

# The repository checkout is untrusted content (for example a pull request).
# Remember where it is, then leave it, so the balena CLI and SDK never load a
# balenarc.yml / resinrc.yml from it: they read those from the current directory.
GITHUB_WORKSPACE="${GITHUB_WORKSPACE:-$PWD}"
export GITHUB_WORKSPACE

# Pin the settings that decide where the token is sent and stored. Environment
# variables take precedence over every balenarc.yml, including one in $HOME.
BALENA_URL="${BALENA_URL:-balena-cloud.com}"
BALENARC_BALENA_URL=${BALENA_URL}
BALENARC_API_URL="https://api.${BALENA_URL}"
# Keep the token and registry secrets in a private directory inside this
# container, not in $HOME, which the runner mounts from the host and keeps for
# later steps of the job
BALENARC_DATA_DIRECTORY="$(mktemp -d)"
export BALENARC_BALENA_URL BALENARC_API_URL BALENARC_DATA_DIRECTORY

cd "$(mktemp -d)"

[ -z "${BALENA_TOKEN}" ] && echo "BALENA_TOKEN input cannot be empty" && exit 1

# Authenticate CLI with token
balena login --token "${BALENA_TOKEN}"

# Test CLI is working
balena whoami > /dev/null

# Test git is working
git --version

# Fix for https://github.com/actions/checkout/issues/760
git config --global --add safe.directory /github/workspace

if [ -n "${REGISTRY_SECRETS}" ]; then
  echo "${REGISTRY_SECRETS}" > "${BALENARC_DATA_DIRECTORY}/secrets.json"
fi

# The CLI now reads the token and registry secrets from the data directory;
# do not hand them to the action process environment as well
unset BALENA_TOKEN REGISTRY_SECRETS

# Run action
exec node /app/build/main.js
