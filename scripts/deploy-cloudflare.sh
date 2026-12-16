#!/bin/sh
# Deploy Decision Helper to Cloudflare (Workers with static assets).
#
# First time:
#   - either log in interactively:   npx wrangler@4 login
#   - or set an API token:           export CLOUDFLARE_API_TOKEN=...   (permission: Workers Scripts: Edit)
#     and, if the token can see several accounts: export CLOUDFLARE_ACCOUNT_ID=...
# Then run:  sh scripts/deploy-cloudflare.sh
# Extra arguments are passed to "wrangler deploy", e.g. --dry-run
set -eu
cd "$(dirname "$0")/.."

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 18 or later is needed (only for testing and for running wrangler)." >&2
  exit 1
fi

echo "Running tests..."
node --test tests/*.test.mjs

if [ -z "${CLOUDFLARE_API_TOKEN:-}" ]; then
  echo "CLOUDFLARE_API_TOKEN is not set; wrangler will use your 'wrangler login' session."
fi

echo "Deploying public/ to Cloudflare..."
npx --yes wrangler@4 deploy "$@"
