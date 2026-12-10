$ErrorActionPreference = 'Stop'
$atlasRoot = $PSScriptRoot
$atlasConfigPath = Join-Path $atlasRoot 'data\auto-update-config.json'
if (Test-Path -LiteralPath $atlasConfigPath) {
    $atlasConfig = Get-Content -LiteralPath $atlasConfigPath -Raw -Encoding utf8 | ConvertFrom-Json
    try { Invoke-RestMethod -Method Post -Uri ('http://127.0.0.1:' + $atlasConfig.port + '/api/stop') -Headers @{'X-Atlas-Token'=$atlasConfig.token} -ContentType 'application/json' -Body '{}' -TimeoutSec 5 | Out-Null } catch { Write-Output '本机更新助手当前未响应。' }
    for ($atlasAttempt = 0; $atlasAttempt -lt 20; $atlasAttempt++) {
        try { Invoke-RestMethod -Uri ('http://127.0.0.1:' + $atlasConfig.port + '/health') -TimeoutSec 1 | Out-Null; Start-Sleep -Milliseconds 100 } catch { break }
    }
}
$atlasShortcutPath = Join-Path ([Environment]::GetFolderPath('Startup')) '本机能力图谱-打开时更新.lnk'
if (Test-Path -LiteralPath $atlasShortcutPath) {
    $atlasShell = New-Object -ComObject WScript.Shell
    $atlasShortcut = $atlasShell.CreateShortcut($atlasShortcutPath)
    if ($atlasShortcut.Arguments.Contains((Join-Path $atlasRoot 'auto_update_service.py'))) { Remove-Item -LiteralPath $atlasShortcutPath }
}
Write-Output '已停用此工程的自动更新助手。网页快照和标签仍可使用。'
