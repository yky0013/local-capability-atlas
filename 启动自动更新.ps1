$ErrorActionPreference = 'Stop'
$atlasRoot = $PSScriptRoot
$atlasPython = (Get-Command python -ErrorAction Stop).Source
$atlasPythonw = Join-Path (Split-Path -Parent $atlasPython) 'pythonw.exe'
if (-not (Test-Path -LiteralPath $atlasPythonw)) { throw '没有找到 pythonw.exe，无法启动无窗口更新助手。' }
$atlasService = Join-Path $atlasRoot 'auto_update_service.py'
& $atlasPython $atlasService init
if ($LASTEXITCODE -ne 0) { throw '更新助手配置失败。' }
$atlasStartup = [Environment]::GetFolderPath('Startup')
$atlasShortcutPath = Join-Path $atlasStartup '本机能力图谱-打开时更新.lnk'
$atlasShell = New-Object -ComObject WScript.Shell
$atlasShortcut = $atlasShell.CreateShortcut($atlasShortcutPath)
if ((Test-Path -LiteralPath $atlasShortcutPath) -and $atlasShortcut.Arguments -and -not $atlasShortcut.Arguments.Contains($atlasService)) { throw '同名启动快捷方式属于其他工程，已保留。' }
$atlasArguments = '"' + $atlasService + '" serve'
$atlasShortcut.TargetPath = $atlasPythonw
$atlasShortcut.Arguments = $atlasArguments
$atlasShortcut.WorkingDirectory = $atlasRoot
$atlasShortcut.WindowStyle = 7
$atlasShortcut.Description = '本机能力图谱每日首次打开时自动检查，也可在图谱内手动更新。'
$atlasShortcut.Save()
$atlasConfig = Get-Content -LiteralPath (Join-Path $atlasRoot 'data\auto-update-config.json') -Raw -Encoding utf8 | ConvertFrom-Json
$atlasStatusUri = 'http://127.0.0.1:' + $atlasConfig.port + '/api/status'
$atlasRunning = $false
try { Invoke-RestMethod -Uri $atlasStatusUri -Headers @{'X-Atlas-Token'=$atlasConfig.token} -TimeoutSec 2 | Out-Null; $atlasRunning = $true } catch {}
if (-not $atlasRunning) { Start-Process -FilePath $atlasPythonw -ArgumentList $atlasArguments -WorkingDirectory $atlasRoot -WindowStyle Hidden }
for ($atlasAttempt = 0; $atlasAttempt -lt 20 -and -not $atlasRunning; $atlasAttempt++) {
    try { Invoke-RestMethod -Uri $atlasStatusUri -Headers @{'X-Atlas-Token'=$atlasConfig.token} -TimeoutSec 1 | Out-Null; $atlasRunning = $true } catch { Start-Sleep -Milliseconds 150 }
}
if (-not $atlasRunning) { throw '更新助手未能响应；网页快照仍可使用。' }
Write-Output '已启用本机更新助手。每天首次打开时自动检查，点击“检查更新”可随时手动检查。'
