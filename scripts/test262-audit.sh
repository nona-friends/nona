#!/usr/bin/env bash
# Scoped Linux x64 validation. Supply a group as the second argument or set
# TEST262_PATH_FILTER / TEST262_FILE_LIST. Full audits use the hosted workflow.
# Resume with the same directory; TEST262_RERUN_IDS names a file of case IDs.
set -eu
cd "$(dirname "$0")/.."
npm run build
node scripts/test262-audit.mjs "$@"
