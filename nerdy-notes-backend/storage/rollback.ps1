# This changes only the local optional mapping database, never production.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Manifest,[Parameter(Mandatory)][string]$NotesExport,
      [Parameter(Mandatory)][string]$Mapping,[switch]$Execute)
$ErrorActionPreference='Stop'
if(-not(Test-Path -LiteralPath $Mapping -PathType Leaf)){throw 'Existing mapping required'}
$mode=if($Execute){'--rollback'}else{'--rollback-dry-run'}
& node (Join-Path $PSScriptRoot 'references.js') $Manifest $NotesExport $mode $Mapping
if($LASTEXITCODE -ne 0){throw 'Rollback validation failed'}
