# Prepare only. No credentials are accepted on the command line.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$ConfigFile,[Parameter(Mandatory)][string]$Database,
      [Parameter(Mandatory)][string]$Directory,[switch]$Execute)
$ErrorActionPreference='Stop'
if ($Database -notmatch '^[a-zA-Z0-9_-]+$') {throw 'Invalid database name'}
if (-not $Execute) {Write-Output 'Dry run. No database connection or output.'; return}
$dir=(Resolve-Path -LiteralPath $Directory).Path
$config=(Resolve-Path -LiteralPath $ConfigFile).Path
$archive=Join-Path $dir ("notes-db-"+[DateTime]::UtcNow.ToString("yyyyMMdd-HHmmss")+".archive.gz")
if(Test-Path -LiteralPath $archive){throw 'Archive already exists'}
& mongodump "--config=$config" "--db=$Database" "--archive=$archive" --gzip --quiet
if($LASTEXITCODE -ne 0 -or (Get-Item -LiteralPath $archive).Length -eq 0){throw 'Dump incomplete'}
(Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash | Set-Content -LiteralPath "$archive.sha256"
Write-Output 'Verify restoration to a fresh disposable database before release.'
