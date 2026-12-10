param([string]$SessionFile)

$ErrorActionPreference = 'Stop'
$env:PYTHONIOENCODING = 'utf-8'
$atlasRoot = $PSScriptRoot
$snapshotStamp = [DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).ToString('yyyyMMdd-HHmmss-fff')
$snapshotRoot = Join-Path $atlasRoot ('updates\snapshots\' + $snapshotStamp)
New-Item -ItemType Directory -Path $snapshotRoot -ErrorAction Stop | Out-Null
foreach ($atlasItem in @('data', 'src', 'native', '打开分类网页.html', 'README.md', 'AGENTS.md', 'build.py', 'audit.py', 'collect_host.py', 'session_inventory.py', 'check_runtimes.py', 'environment_catalog.py', 'native_scan.py', 'knowledge_store.py', 'knowledge_search.py', 'refresh.ps1')) {
    $atlasSource = Join-Path $atlasRoot $atlasItem
    if (Test-Path -LiteralPath $atlasSource) { Copy-Item -LiteralPath $atlasSource -Destination $snapshotRoot -Recurse }
}
foreach ($scriptName in @('collect_host.py', 'check_runtimes.py', 'environment_catalog.py', 'audit.py', 'build.py')) {
    if ($scriptName -eq 'collect_host.py' -and $SessionFile) {
        & python (Join-Path $atlasRoot $scriptName) --session-file $SessionFile
    } else {
        & python (Join-Path $atlasRoot $scriptName)
    }
    if ($LASTEXITCODE -ne 0) { throw "Refresh failed at $scriptName" }
}
Write-Output "Updated the fixed page. Previous snapshot: $snapshotRoot"
Write-Output 'Session tools and MCP probes retain their own observation timestamps. Changed translations fall back to original text until reviewed.'
