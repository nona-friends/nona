#!/usr/bin/env bash
# Hosted Linux x64 supported-contract audit. No arguments select every root,
# including intl402 and category-root files. Optional second argument scopes
# the inventory; it is recorded as a filter, never a full audit claim.
# Resume with the same directory; TEST262_RERUN_IDS names a file of case IDs.
set -eu
cd "$(dirname "$0")/.."
npm run build
node scripts/test262-audit.mjs "$@"
