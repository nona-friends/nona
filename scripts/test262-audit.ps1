# Scoped Windows x64 validation. Supply Group or set TEST262_PATH_FILTER or
# TEST262_FILE_LIST. Full audits use the hosted workflow. Resume with the same Out.
# TEST262_RERUN_IDS names a file of exact path#variant IDs (see docs/test262.md).
[CmdletBinding()]
param([string]$Out = 'work\test262-audit', [string]$Group = '')
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
npm run build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$auditArgs = @('scripts/test262-audit.mjs', $Out)
if ($Group) { $auditArgs += $Group }
node @auditArgs
exit $LASTEXITCODE
