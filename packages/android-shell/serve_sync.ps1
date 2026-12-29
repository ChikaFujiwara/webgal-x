# WebGAL Android 局域网差量同步服务启动脚本
#
# 用法：
#   .\serve_sync.ps1 -Config <path/to/apk.json>
#   .\serve_sync.ps1 -Dir <path/to/dist> -Port 8765
param(
    [string]$Config,
    [string]$Dir,
    [int]$Port = 8765,
    [int]$Workers = 8
)

$ErrorActionPreference = 'Stop'

$scriptPath = Join-Path $PSScriptRoot 'sync_server.py'
if (!(Test-Path $scriptPath)) {
    throw "未找到 sync_server.py: $scriptPath"
}

$pyArgs = @($scriptPath, '--port', "$Port", '--workers', "$Workers")
if ($Config) {
    $pyArgs += @('--config', ([System.IO.Path]::GetFullPath($Config)))
} elseif ($Dir) {
    $pyArgs += @('--dir', ([System.IO.Path]::GetFullPath($Dir)))
} else {
    throw '请传入 -Config <apk.json> 或 -Dir <WebGAL目录>'
}

& python @pyArgs
exit $LASTEXITCODE
