# Installs the newest job-radar zip from Downloads into this project and uploads it.
$ErrorActionPreference = 'Stop'
$repo = $PSScriptRoot
$tmp = "$env:TEMP\job-radar-new"
$zip = Get-ChildItem "$HOME\Downloads" -Filter 'job-radar*.zip' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $zip) { throw "STOP: no job-radar zip in Downloads." }
if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
Expand-Archive -LiteralPath $zip.FullName -DestinationPath $tmp
function Get-Version($folder) { [int]([regex]::Match((Get-Content "$folder\app\sw.js" -Raw), 'radar-(\d+)').Groups[1].Value) }
$new = Get-Version "$tmp\job-radar"
$old = Get-Version $repo
if ($new -le $old) { throw "STOP: that zip is version $new and you already have version $old. Download the new one." }
Remove-Item "$tmp\job-radar\app\data\jobs.json"
Set-Location $repo
git pull --rebase
if ($LASTEXITCODE) { throw "STOP: could not get the latest version." }
Copy-Item "$tmp\job-radar\*" $repo -Recurse -Force
git add .
git commit -m "Update to version $new"
git push
