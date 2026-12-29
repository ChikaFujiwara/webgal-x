# WebGAL Android 公共壳工程

供多个 WebGAL 移植项目共用的参数化 Android WebView 离线壳工程，支持：

- `WebViewAssetLoader` 离线资源加载与 `.mp4` HTTP `206 Partial Content` Range 分段读取
- **Thin 轻量壳 + 局域网 `manifest` 差量同步模式**（`-Thin`）：APK 不内置游戏资源（仅几 MB），首次启动从 PC 局域网全量同步至应用私有目录，后续改脚本/立绘只需按文件差量秒级热更，且 WebView 同源不变（`localStorage` / `IndexedDB` 存档不丢失）
- `AndroidBridge.exportFile` 免权限存档导出 / 文件选择器导入
- 切到后台自动暂停正在播放的音视频与 `AudioContext`（含 `webView.onPause()` / `pauseTimers()`），切回前台自动恢复

## 各游戏接入方式

在游戏目录（如 `android-config/`）下准备图标 `ic_launcher.png` 和配置文件 `apk.json`（UTF-8）：

```json
{
  "applicationId": "com.example.mygame.webgal",
  "appName": "My Visual Novel",
  "versionCode": 11,
  "versionName": "1.0.11",
  "assetsDir": "../webgal",
  "icon": "ic_launcher.png",
  "outputApk": "../my-game.apk"
}
```

> 相对路径均以 `apk.json` 所在目录为基准解析；升级版本时保持 `applicationId` 不变即可覆盖安装并保留存档。

## 打包命令

### 1. 轻量同步壳 + 局域网差量更新（推荐开发/更新脚本期间使用）

```powershell
# 1）只打几 MB 的同步壳（默认输出为 <outputApk>-thin.apk，不覆盖全量包）
.\packages\android-shell\build_apk.ps1 -Config <path/to/apk.json> -Thin -NoBump

# 2）在 PC 上启动局域网差量同步服务（默认端口 8765，自动缓存 MD5 哈希）
.\packages\android-shell\serve_sync.ps1 -Config <path/to/apk.json>
```

手机端操作：
- 首次打开 Thin APK 会弹出同步面板（已自动填入打包时探测到的 PC 局域网地址），点击 **「检查并同步」** 即可下载。
- 后续电脑端修改脚本后，在游戏内按 **手机返回键** → 选择 **「同步资源更新」** → 点击 **「检查并同步」**，只传输改动文件并自动刷新游戏。
- 若使用 USB 调试，可执行 `adb reverse tcp:8765 tcp:8765`，手机端填入 `http://127.0.0.1:8765` 走 USB 线高速同步。

### 2. 全量离线 APK 打包（发布单文件包）

```powershell
# 自动递增 versionCode / versionName 并回写 apk.json
.\packages\android-shell\build_apk.ps1 -Config <path/to/apk.json>

# 指定版本号
...\build_apk.ps1 -Config ...\apk.json -Version 1.1.0

# 不递增版本号
...\build_apk.ps1 -Config ...\apk.json -NoBump

# 编译后直接 adb install -r 安装到已连接设备
...\build_apk.ps1 -Config ...\apk.json -Install
```
