# 公共 WebGAL Android 壳打包脚本
#
# 用法：
#   .\build_apk.ps1 -Config <path/to/apk.json>
#   .\build_apk.ps1 -Config <path/to/apk.json> -Version 1.1.0
#   .\build_apk.ps1 -Config <path/to/apk.json> -NoBump
#   .\build_apk.ps1 -Config <path/to/apk.json> -Install
#   .\build_apk.ps1 -Config <path/to/apk.json> -Thin -NoBump
#   .\build_apk.ps1 -Config <path/to/apk.json> -Thin -SyncUrl http://192.168.1.100:8765
param(
    [Parameter(Mandatory = $true)]
    [string]$Config,
    [string]$Version,
    [switch]$NoBump,
    [switch]$Install,
    [switch]$Thin,
    [string]$SyncUrl,
    [int]$SyncPort = 8765,
    [string]$OutputApk
)

$ErrorActionPreference = 'Stop'

$gradle = Join-Path $env:USERPROFILE '.gradle\dists\gradle-8.7\bin\gradle.bat'
if (!(Test-Path $gradle)) { throw "未找到 Gradle 8.7: $gradle" }
if (!$env:ANDROID_HOME)   { throw '未设置 ANDROID_HOME' }

$apksigner = Join-Path $env:ANDROID_HOME 'build-tools\34.0.0\apksigner.bat'
if (!(Test-Path $apksigner)) { throw "未找到 apksigner: $apksigner" }

$configPath = [System.IO.Path]::GetFullPath($Config)
if (!(Test-Path $configPath)) { throw "未找到配置文件: $configPath" }
$configDir = Split-Path -Parent $configPath

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$rawJson   = [System.IO.File]::ReadAllText($configPath, [System.Text.Encoding]::UTF8)
$cfg       = $rawJson | ConvertFrom-Json

$isSyncMode = [bool]$Thin -or ($null -ne $cfg.syncMode -and [bool]$cfg.syncMode)

$requiredFields = @('applicationId', 'appName', 'versionCode', 'versionName', 'icon', 'outputApk')
if (!$isSyncMode) {
    $requiredFields += 'assetsDir'
}
foreach ($field in $requiredFields) {
    if ($null -eq $cfg.$field -or ($cfg.$field -is [string] -and [string]::IsNullOrWhiteSpace($cfg.$field))) {
        throw "配置文件缺少必填字段: $field"
    }
}

function Resolve-ConfigPath([string]$baseDir, [string]$target) {
    if ([System.IO.Path]::IsPathRooted($target)) {
        return [System.IO.Path]::GetFullPath($target)
    }
    return [System.IO.Path]::GetFullPath((Join-Path $baseDir $target))
}

function Get-PrimaryLanIp {
    try {
        $addrs = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop |
            Where-Object {
                $_.IPAddress -notlike '127.*' -and
                $_.IPAddress -notlike '169.254.*' -and
                $_.IPAddress -ne '0.0.0.0'
            } |
            Sort-Object @{
                Expression = {
                    if ($_.InterfaceAlias -match 'WLAN|Wi-Fi|Ethernet|以太网' -and $_.IPAddress -like '192.168.*') { 0 }
                    elseif ($_.IPAddress -like '192.168.*') { 1 }
                    elseif ($_.IPAddress -like '10.*' -or $_.IPAddress -like '172.*') { 2 }
                    else { 3 }
                }
            }, InterfaceMetric
        $first = $addrs | Select-Object -First 1
        if ($first) { return [string]$first.IPAddress }
    } catch {
    }
    return $null
}

$assetsDir = ''
if ($cfg.assetsDir -and -not [string]::IsNullOrWhiteSpace([string]$cfg.assetsDir)) {
    $assetsDir = Resolve-ConfigPath $configDir ([string]$cfg.assetsDir)
    if (!$isSyncMode -and !(Test-Path $assetsDir)) {
        throw "未找到 assetsDir: $assetsDir"
    }
}

$iconPath = Resolve-ConfigPath $configDir ([string]$cfg.icon)
if (!(Test-Path $iconPath)) { throw "未找到 icon: $iconPath" }

if ($OutputApk) {
    $outApk = Resolve-ConfigPath (Get-Location).Path $OutputApk
} else {
    $baseOutApk = Resolve-ConfigPath $configDir ([string]$cfg.outputApk)
    $cfgSyncMode = ($null -ne $cfg.syncMode -and [bool]$cfg.syncMode)
    if ($Thin -and !$cfgSyncMode) {
        $dir = Split-Path -Parent $baseOutApk
        $stem = [System.IO.Path]::GetFileNameWithoutExtension($baseOutApk)
        $ext = [System.IO.Path]::GetExtension($baseOutApk)
        $outApk = Join-Path $dir "$stem-thin$ext"
    } else {
        $outApk = $baseOutApk
    }
}

$resolvedSyncUrl = ''
if ($SyncUrl) {
    $resolvedSyncUrl = $SyncUrl.Trim().TrimEnd('/')
} elseif ($cfg.syncUrl -and -not [string]::IsNullOrWhiteSpace([string]$cfg.syncUrl)) {
    $resolvedSyncUrl = ([string]$cfg.syncUrl).Trim().TrimEnd('/')
} elseif ($isSyncMode) {
    $lanIp = Get-PrimaryLanIp
    if ($lanIp) {
        $resolvedSyncUrl = "http://${lanIp}:$SyncPort"
    } else {
        $resolvedSyncUrl = "http://127.0.0.1:$SyncPort"
    }
}

# ---------- 1. 版本号 ----------
$oldCode = [int]$cfg.versionCode
$oldName = [string]$cfg.versionName

if ($NoBump) {
    $newCode = $oldCode
    $newName = if ($Version) { $Version } else { $oldName }
} else {
    $newCode = $oldCode + 1
    if ($Version) {
        $newName = $Version
    } else {
        $segs    = $oldName.Split('.')
        $base    = if ($segs.Count -ge 2) { "$($segs[0]).$($segs[1])" } else { '1.0' }
        $newName = "$base.$newCode"
    }
}

if ($newCode -ne $oldCode -or $newName -ne $oldName) {
    $cfg.versionCode = $newCode
    $cfg.versionName = $newName
    $updatedJson = ($cfg | ConvertTo-Json -Depth 10) + "`r`n"
    [System.IO.File]::WriteAllText($configPath, $updatedJson, $utf8NoBom)
    Write-Host "版本号：$oldName ($oldCode)  ->  $newName ($newCode)" -ForegroundColor Yellow
} else {
    Write-Host "版本号保持不变：$newName ($newCode)" -ForegroundColor DarkGray
}

if ($isSyncMode) {
    Write-Host "模式：Thin 差量同步壳（不打入游戏资源，默认同步地址: $resolvedSyncUrl）" -ForegroundColor Magenta
} else {
    Write-Host "模式：全量离线包（assetsDir: $assetsDir）" -ForegroundColor DarkGray
}

# ---------- 2. 准备 .staging ----------
$stagingDir  = Join-Path $PSScriptRoot '.staging'
$resDir      = Join-Path $stagingDir 'res'
$valuesDir   = Join-Path $resDir 'values'
$mipmapDir   = Join-Path $resDir 'mipmap-xxhdpi'

if (Test-Path $stagingDir) {
    Remove-Item $stagingDir -Recurse -Force
}
New-Item -ItemType Directory -Path $valuesDir -Force | Out-Null
New-Item -ItemType Directory -Path $mipmapDir -Force | Out-Null

Copy-Item $iconPath (Join-Path $mipmapDir 'ic_launcher.png') -Force

# XML + Android string 资源转义
$appNameStr = [string]$cfg.appName
$escapedXml = [System.Security.SecurityElement]::Escape($appNameStr)
$escapedAndroid = $escapedXml.Replace('\', '\\').Replace("'", "\'").Replace('"', '\"')
$stringsXml = @"
<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">$escapedAndroid</string>
</resources>
"@
[System.IO.File]::WriteAllText((Join-Path $valuesDir 'strings.xml'), $stringsXml, $utf8NoBom)

$buildConfigObj = [ordered]@{
    applicationId = [string]$cfg.applicationId
    appName       = $appNameStr
    versionCode   = $newCode
    versionName   = $newName
    assetsDir     = $assetsDir
    syncMode      = $isSyncMode
    syncUrl       = $resolvedSyncUrl
}
$buildConfigJson = ($buildConfigObj | ConvertTo-Json -Depth 5) + "`r`n"
[System.IO.File]::WriteAllText((Join-Path $stagingDir 'build-config.json'), $buildConfigJson, $utf8NoBom)

# ---------- 3. 编译 ----------
Write-Host '== 1/3 编译 ==' -ForegroundColor Cyan
$cwd = Get-Location
Set-Location $PSScriptRoot
try {
    & $gradle assembleDebug --no-daemon --console=plain
    if ($LASTEXITCODE -ne 0) { throw "Gradle 编译失败（exit $LASTEXITCODE）" }
} finally {
    Set-Location $cwd
}

# ---------- 4. 输出与校验 ----------
$builtApk = Join-Path $PSScriptRoot 'app\build\outputs\apk\debug\app-debug.apk'
if (!(Test-Path $builtApk)) { throw "未找到编译产物: $builtApk" }

$outParent = Split-Path -Parent $outApk
if (!(Test-Path $outParent)) {
    New-Item -ItemType Directory -Path $outParent -Force | Out-Null
}

Write-Host '== 2/3 复制产物 ==' -ForegroundColor Cyan
Copy-Item $builtApk $outApk -Force

Write-Host '== 3/3 校验签名 ==' -ForegroundColor Cyan
& $apksigner verify --print-certs $outApk | Out-Host
if ($LASTEXITCODE -ne 0) { throw 'apksigner 校验失败' }

$size = [math]::Round((Get-Item $outApk).Length / 1MB, 2)
Write-Host "完成：$outApk" -ForegroundColor Green
Write-Host "      $newName / versionCode $newCode / $size MiB" -ForegroundColor Green

if ($Install) {
    $adb = Join-Path $env:ANDROID_HOME 'platform-tools\adb.exe'
    $devices = & $adb devices | Select-String 'device$'
    if (!$devices) { Write-Warning '没有已连接设备，跳过安装'; return }
    Write-Host '== 安装到设备 ==' -ForegroundColor Cyan
    & $adb install -r $outApk
}
