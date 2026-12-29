package com.webgal.android.shell;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.res.AssetFileDescriptor;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MainActivity extends AppCompatActivity {
    private static final String BG_MEDIA_GUARD_JS =
            "(function(){"
                    + "if(window.__androidBgInstalled)return;"
                    + "window.__androidBgInstalled=true;"
                    + "var inBg=false;"
                    + "var trackedMedia=new Set();"
                    + "var pausedMedia=new Set();"
                    + "var trackedCtx=new Set();"
                    + "var suspendedCtx=new Set();"
                    + "var endedHooked=new WeakSet();"
                    + "var origPlay=HTMLMediaElement.prototype.play;"
                    + "function trackMedia(el){"
                    + "if(!el)return;"
                    + "trackedMedia.add(el);"
                    + "if(!endedHooked.has(el)){"
                    + "endedHooked.add(el);"
                    + "el.addEventListener('ended',function(){"
                    + "if(!el.isConnected){trackedMedia.delete(el);pausedMedia.delete(el);}"
                    + "});"
                    + "}"
                    + "}"
                    + "HTMLMediaElement.prototype.play=function(){"
                    + "trackMedia(this);"
                    + "if(inBg){pausedMedia.add(this);return Promise.resolve();}"
                    + "return origPlay.apply(this,arguments);"
                    + "};"
                    + "function makeWrappedAC(Orig){"
                    + "var Wrapped=function(){"
                    + "var ctx=arguments.length?new Orig(arguments[0]):new Orig();"
                    + "trackedCtx.add(ctx);"
                    + "return ctx;"
                    + "};"
                    + "Wrapped.prototype=Orig.prototype;"
                    + "return Wrapped;"
                    + "}"
                    + "var OrigAC=window.AudioContext;"
                    + "var OrigWebkitAC=window.webkitAudioContext;"
                    + "if(typeof OrigAC==='function'){"
                    + "window.AudioContext=makeWrappedAC(OrigAC);"
                    + "if(OrigWebkitAC===OrigAC){window.webkitAudioContext=window.AudioContext;}"
                    + "else if(typeof OrigWebkitAC==='function'){window.webkitAudioContext=makeWrappedAC(OrigWebkitAC);}"
                    + "}else if(typeof OrigWebkitAC==='function'){"
                    + "window.webkitAudioContext=makeWrappedAC(OrigWebkitAC);"
                    + "}"
                    + "window.__androidBgPause=function(bg){"
                    + "inBg=!!bg;"
                    + "if(inBg){"
                    + "var list=[];"
                    + "trackedMedia.forEach(function(el){list.push(el);});"
                    + "var dom=document.querySelectorAll('audio, video');"
                    + "for(var i=0;i<dom.length;i++){"
                    + "if(list.indexOf(dom[i])===-1)list.push(dom[i]);"
                    + "}"
                    + "for(var j=0;j<list.length;j++){"
                    + "var el=list[j];"
                    + "if(!el.paused&&!el.ended){"
                    + "pausedMedia.add(el);"
                    + "try{el.pause();}catch(e){}"
                    + "}"
                    + "}"
                    + "trackedCtx.forEach(function(ctx){"
                    + "if(ctx&&ctx.state==='running'&&typeof ctx.suspend==='function'){"
                    + "suspendedCtx.add(ctx);"
                    + "try{ctx.suspend().catch(function(){});}catch(e){}"
                    + "}"
                    + "});"
                    + "}else{"
                    + "var toResume=Array.from(pausedMedia);"
                    + "pausedMedia.clear();"
                    + "for(var k=0;k<toResume.length;k++){"
                    + "var m=toResume[k];"
                    + "if(m&&!m.ended&&(m.src||m.currentSrc)){"
                    + "try{var p=origPlay.call(m);if(p&&typeof p.catch==='function')p.catch(function(){});}catch(e){}"
                    + "}"
                    + "}"
                    + "var ctxList=Array.from(suspendedCtx);"
                    + "suspendedCtx.clear();"
                    + "for(var n=0;n<ctxList.length;n++){"
                    + "var c=ctxList[n];"
                    + "if(c&&c.state==='suspended'&&typeof c.resume==='function'){"
                    + "try{c.resume().catch(function(){});}catch(e){}"
                    + "}"
                    + "}"
                    + "}"
                    + "};"
                    + "})();";

    private static final String GAME_ENTRY_URL = "https://appassets.androidplatform.net/assets/index.html";

    private FrameLayout rootContainer;
    private WebView webView;
    private AssetStorage assetStorage;
    private SyncOverlayController syncOverlayController;
    private boolean gameLoaded = false;
    private long lastBackTime = 0L;
    private ValueCallback<Uri[]> filePathCallback;
    private String pendingExportContent;
    private boolean isInBackground = false;
    private boolean webViewPaused = false;
    private boolean isPortraitMode = false;

    private final ActivityResultLauncher<Intent> fileChooserLauncher =
            registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
                if (filePathCallback == null) return;
                Uri[] results = null;
                if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
                    Intent data = result.getData();
                    if (data.getData() != null) {
                        results = new Uri[]{data.getData()};
                    } else if (data.getClipData() != null && data.getClipData().getItemCount() > 0) {
                        int count = data.getClipData().getItemCount();
                        results = new Uri[count];
                        for (int i = 0; i < count; i++) {
                            results[i] = data.getClipData().getItemAt(i).getUri();
                        }
                    }
                }
                filePathCallback.onReceiveValue(results);
                filePathCallback = null;
            });

    private final ActivityResultLauncher<Intent> exportFileLauncher =
            registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
                String content = pendingExportContent;
                pendingExportContent = null;
                if (result.getResultCode() == Activity.RESULT_OK
                        && result.getData() != null
                        && result.getData().getData() != null
                        && content != null) {
                    Uri uri = result.getData().getData();
                    try (OutputStream os = getContentResolver().openOutputStream(uri)) {
                        if (os != null) {
                            os.write(content.getBytes(StandardCharsets.UTF_8));
                            os.flush();
                            Toast.makeText(this, "存档已导出", Toast.LENGTH_SHORT).show();
                        }
                    } catch (Exception e) {
                        Toast.makeText(this, "导出失败: " + e.getMessage(), Toast.LENGTH_LONG).show();
                    }
                }
            });

    private class AndroidBridge {
        @JavascriptInterface
        public void exportFile(String filename, String content) {
            runOnUiThread(() -> {
                pendingExportContent = content;
                Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("application/json");
                intent.putExtra(Intent.EXTRA_TITLE,
                        (filename != null && !filename.isEmpty()) ? filename : "saves.json");
                try {
                    exportFileLauncher.launch(intent);
                } catch (Exception e) {
                    pendingExportContent = null;
                    Toast.makeText(MainActivity.this, "无法打开保存选择器", Toast.LENGTH_SHORT).show();
                }
            });
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        Window window = getWindow();
        WindowCompat.setDecorFitsSystemWindows(window, false);
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        window.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS
                | WindowManager.LayoutParams.FLAG_TRANSLUCENT_NAVIGATION);
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = window.getAttributes();
            lp.layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(lp);
        }

        isPortraitMode = isPortraitOrientation(getResources().getConfiguration());

        rootContainer = new FrameLayout(this);
        rootContainer.setBackgroundColor(0xFF000000);

        ViewCompat.setOnApplyWindowInsetsListener(rootContainer, (v, insets) -> {
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            int left = 0;
            int top = 0;
            int right = 0;
            int bottom = ime.bottom;
            if (isPortraitMode) {
                Insets bars = insets.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.systemBars());
                Insets cutout = insets.getInsets(WindowInsetsCompat.Type.displayCutout());
                left = Math.max(bars.left, cutout.left);
                top = Math.max(bars.top, cutout.top);
                right = Math.max(bars.right, cutout.right);
                bottom = Math.max(Math.max(bars.bottom, cutout.bottom), ime.bottom);
            }
            if (v.getPaddingLeft() != left
                    || v.getPaddingTop() != top
                    || v.getPaddingRight() != right
                    || v.getPaddingBottom() != bottom) {
                v.setPadding(left, top, right, bottom);
            }
            return WindowInsetsCompat.CONSUMED;
        });

        webView = new WebView(this);
        webView.setBackgroundColor(0xFF000000);
        rootContainer.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        if (BuildConfig.SYNC_MODE) {
            assetStorage = new AssetStorage(this);
            syncOverlayController = new SyncOverlayController(this, assetStorage, forceReload -> {
                loadOrResumeGame(forceReload);
                applySystemBars();
            });
            rootContainer.addView(syncOverlayController.getView(), new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        }

        setContentView(rootContainer);

        applySystemBars();

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        webView.addJavascriptInterface(new AndroidBridge(), "AndroidBridge");

        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(
                    webView, BG_MEDIA_GUARD_JS, Collections.singleton("*"));
        }

        final WebViewAssetLoader assetLoader = BuildConfig.SYNC_MODE
                ? null
                : new WebViewAssetLoader.Builder()
                        .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                        .build();

        webView.setWebViewClient(new WebViewClient() {
            private final Pattern rangePattern = Pattern.compile("bytes=(\\d*)-(\\d*)");

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                view.evaluateJavascript(BG_MEDIA_GUARD_JS, null);
            }

            @Nullable
            @Override
            public WebResourceResponse shouldInterceptRequest(
                    @NonNull WebView view, @NonNull WebResourceRequest request) {
                Uri uri = request.getUrl();
                String rawPath = uri.getPath();
                if (BuildConfig.SYNC_MODE) {
                    if ("appassets.androidplatform.net".equalsIgnoreCase(uri.getHost())
                            && rawPath != null
                            && rawPath.startsWith("/assets/")) {
                        String assetPath = rawPath.substring("/assets/".length());
                        return assetStorage.serveLocalFile(assetPath, request.getRequestHeaders());
                    }
                    return null;
                }
                if (rawPath != null && rawPath.startsWith("/assets/") && rawPath.toLowerCase().endsWith(".mp4")) {
                    String assetPath = rawPath.substring("/assets/".length());
                    try {
                        return serveMp4Asset(assetPath, request.getRequestHeaders());
                    } catch (IOException ignored) {
                    }
                }
                WebResourceResponse resp = assetLoader.shouldInterceptRequest(uri);
                if (resp != null && rawPath != null) {
                    String path = rawPath.toLowerCase();
                    if (path.endsWith(".ogg")) {
                        resp.setMimeType("audio/ogg");
                    } else if (path.endsWith(".mp4")) {
                        resp.setMimeType("video/mp4");
                    } else if (path.endsWith(".webp")) {
                        resp.setMimeType("image/webp");
                    } else if (path.endsWith(".js")) {
                        resp.setMimeType("application/javascript");
                    } else if (path.endsWith(".css")) {
                        resp.setMimeType("text/css");
                    } else if (path.endsWith(".json")) {
                        resp.setMimeType("application/json");
                    } else if (path.endsWith(".otf")) {
                        resp.setMimeType("font/otf");
                    } else if (path.endsWith(".ttf")) {
                        resp.setMimeType("font/ttf");
                    } else if (path.endsWith(".woff2")) {
                        resp.setMimeType("font/woff2");
                    } else if (path.endsWith(".txt") || path.endsWith(".scss")) {
                        resp.setMimeType("text/plain");
                    }
                }
                return resp;
            }

            private WebResourceResponse serveMp4Asset(String assetPath, Map<String, String> reqHeaders) throws IOException {
                final AssetFileDescriptor afd = getAssets().openFd(assetPath);
                final long totalLength = afd.getLength();
                String rangeHeader = null;
                if (reqHeaders != null) {
                    for (Map.Entry<String, String> entry : reqHeaders.entrySet()) {
                        if ("range".equalsIgnoreCase(entry.getKey())) {
                            rangeHeader = entry.getValue();
                            break;
                        }
                    }
                }

                long start = 0;
                long end = totalLength - 1;
                boolean isPartial = false;
                if (rangeHeader != null) {
                    Matcher m = rangePattern.matcher(rangeHeader.trim());
                    if (m.find()) {
                        String startStr = m.group(1);
                        String endStr = m.group(2);
                        if (!startStr.isEmpty()) {
                            start = Long.parseLong(startStr);
                            if (!endStr.isEmpty()) {
                                end = Math.min(totalLength - 1, Long.parseLong(endStr));
                            }
                            isPartial = true;
                        } else if (!endStr.isEmpty()) {
                            long suffix = Long.parseLong(endStr);
                            start = Math.max(0, totalLength - suffix);
                            isPartial = true;
                        }
                    }
                }

                if (start < 0 || start >= totalLength || end < start) {
                    afd.close();
                    Map<String, String> errHeaders = new HashMap<>();
                    errHeaders.put("Content-Range", "bytes */" + totalLength);
                    errHeaders.put("Access-Control-Allow-Origin", "*");
                    return new WebResourceResponse("video/mp4", null, 416, "Range Not Satisfiable", errHeaders, null);
                }

                final FileInputStream fis = afd.createInputStream();
                long remainingSkip = start;
                while (remainingSkip > 0) {
                    long skipped = fis.skip(remainingSkip);
                    if (skipped <= 0) {
                        if (fis.read() == -1) break;
                        remainingSkip--;
                    } else {
                        remainingSkip -= skipped;
                    }
                }

                final long rangeStart = start;
                final boolean partial = isPartial;
                final long contentLength = end - start + 1;
                InputStream bounded = new InputStream() {
                    private long pendingSkip = partial ? rangeStart : 0;
                    private long left = contentLength;

                    @Override
                    public long skip(long n) throws IOException {
                        if (n <= 0) return 0;
                        long skipped = 0;
                        if (pendingSkip > 0) {
                            long absorb = Math.min(n, pendingSkip);
                            pendingSkip -= absorb;
                            skipped += absorb;
                            n -= absorb;
                            if (n <= 0) return skipped;
                        }
                        if (left <= 0) return skipped;
                        long actual = fis.skip(Math.min(n, left));
                        if (actual > 0) {
                            left -= actual;
                            skipped += actual;
                        }
                        return skipped;
                    }

                    @Override
                    public int read() throws IOException {
                        pendingSkip = 0;
                        if (left <= 0) return -1;
                        int b = fis.read();
                        if (b != -1) left--;
                        return b;
                    }

                    @Override
                    public int read(byte[] b, int off, int len) throws IOException {
                        pendingSkip = 0;
                        if (left <= 0) return -1;
                        int toRead = (int) Math.min(len, left);
                        int n = fis.read(b, off, toRead);
                        if (n > 0) left -= n;
                        return n;
                    }

                    @Override
                    public void close() throws IOException {
                        try {
                            fis.close();
                        } finally {
                            afd.close();
                        }
                    }
                };

                Map<String, String> headers = new HashMap<>();
                headers.put("Accept-Ranges", "bytes");
                headers.put("Content-Length", String.valueOf(contentLength));
                headers.put("Cache-Control", "private, max-age=3600");
                headers.put("Access-Control-Allow-Origin", "*");
                if (isPartial) {
                    headers.put("Content-Range", "bytes " + start + "-" + end + "/" + totalLength);
                    return new WebResourceResponse("video/mp4", null, 206, "Partial Content", headers, bounded);
                }
                return new WebResourceResponse("video/mp4", null, 200, "OK", headers, bounded);
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage cm) {
                if (cm != null) {
                    if (cm.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                        Log.e("WebGAL-JS", "[" + cm.messageLevel() + "] " + cm.message()
                                + " (" + cm.sourceId() + ":" + cm.lineNumber() + ")");
                    } else if (cm.messageLevel() == ConsoleMessage.MessageLevel.WARNING) {
                        Log.w("WebGAL-JS", "[" + cm.messageLevel() + "] " + cm.message()
                                + " (" + cm.sourceId() + ":" + cm.lineNumber() + ")");
                    }
                }
                return true;
            }

            @Override
            public boolean onShowFileChooser(
                    WebView webView,
                    ValueCallback<Uri[]> callback,
                    FileChooserParams fileChooserParams) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                try {
                    fileChooserLauncher.launch(intent);
                } catch (Exception e) {
                    filePathCallback = null;
                    Toast.makeText(MainActivity.this, "无法打开文件选择器", Toast.LENGTH_SHORT).show();
                    return false;
                }
                return true;
            }
        });

        webView.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
            if (url != null && url.startsWith("blob:")) {
                String safeUrl = url.replace("\\", "\\\\").replace("'", "\\'");
                String js = "fetch('" + safeUrl + "')"
                        + ".then(function(r){return r.text();})"
                        + ".then(function(t){if(window.AndroidBridge)window.AndroidBridge.exportFile('saves.json', t);})"
                        + ".catch(function(){});";
                webView.evaluateJavascript(js, null);
            }
        });

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (BuildConfig.SYNC_MODE && syncOverlayController != null) {
                    if (syncOverlayController.isVisible()) {
                        if (syncOverlayController.isSyncing()) {
                            Toast.makeText(MainActivity.this, "正在同步资源，请先点击取消或等待完成", Toast.LENGTH_SHORT).show();
                            return;
                        }
                        if (gameLoaded && assetStorage.hasPlayableGame()) {
                            syncOverlayController.hide();
                            webView.evaluateJavascript(
                                    "window.__androidBgPause && window.__androidBgPause(false)",
                                    null);
                            applySystemBars();
                            return;
                        }
                        handleDoubleBackExit();
                        return;
                    }
                    showInGameMenu();
                    return;
                }
                handleDoubleBackExit();
            }
        });

        if (BuildConfig.SYNC_MODE) {
            if (assetStorage.hasPlayableGame()) {
                syncOverlayController.hide();
                loadOrResumeGame(false);
            } else {
                syncOverlayController.show();
            }
        } else {
            webView.loadUrl(GAME_ENTRY_URL);
        }
    }

    private void handleDoubleBackExit() {
        long now = System.currentTimeMillis();
        if (now - lastBackTime < 2000) {
            finish();
        } else {
            lastBackTime = now;
            Toast.makeText(MainActivity.this, "再按一次返回键退出游戏", Toast.LENGTH_SHORT).show();
        }
    }

    private void loadOrResumeGame(boolean forceReload) {
        if (!gameLoaded || forceReload) {
            if (forceReload) {
                webView.clearCache(true);
            }
            gameLoaded = true;
            if (syncOverlayController != null) {
                syncOverlayController.setGameLoadedOnce(true);
            }
            webView.loadUrl(GAME_ENTRY_URL);
        } else {
            webView.evaluateJavascript(
                    "window.__androidBgPause && window.__androidBgPause(false)",
                    null);
        }
    }

    private void showInGameMenu() {
        new AlertDialog.Builder(this)
                .setTitle(BuildConfig.GAME_DISPLAY_NAME)
                .setItems(new CharSequence[]{"同步资源更新", "退出游戏", "继续游戏"}, (dialog, which) -> {
                    if (which == 0) {
                        if (webView != null) {
                            webView.evaluateJavascript(
                                    "window.__androidBgPause && window.__androidBgPause(true)",
                                    null);
                        }
                        if (syncOverlayController != null) {
                            syncOverlayController.show();
                        }
                    } else if (which == 1) {
                        finish();
                    } else {
                        applySystemBars();
                    }
                })
                .setOnCancelListener(d -> applySystemBars())
                .show();
    }

    private static boolean isPortraitOrientation(@Nullable Configuration config) {
        return config != null && config.orientation == Configuration.ORIENTATION_PORTRAIT;
    }

    private void applySystemBars() {
        applySystemBars(isPortraitOrientation(getResources().getConfiguration()));
    }

    private void applySystemBars(boolean portrait) {
        isPortraitMode = portrait;
        WindowInsetsControllerCompat controller =
                WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (controller != null) {
            controller.setAppearanceLightStatusBars(false);
            controller.setAppearanceLightNavigationBars(false);
            if (portrait) {
                controller.setSystemBarsBehavior(
                        WindowInsetsControllerCompat.BEHAVIOR_DEFAULT);
                controller.show(WindowInsetsCompat.Type.systemBars());
            } else {
                controller.setSystemBarsBehavior(
                        WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                controller.hide(WindowInsetsCompat.Type.systemBars());
            }
        }
        if (rootContainer != null) {
            ViewCompat.requestApplyInsets(rootContainer);
        }
    }

    @Override
    public void onConfigurationChanged(@NonNull Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        applySystemBars(isPortraitOrientation(newConfig));
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            applySystemBars();
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        isInBackground = true;
        if (webView != null) {
            webView.evaluateJavascript(
                    "window.__androidBgPause && window.__androidBgPause(true)",
                    value -> {
                        if (isInBackground && webView != null && !webViewPaused) {
                            webViewPaused = true;
                            webView.onPause();
                            webView.pauseTimers();
                        }
                    });
        }
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (isInBackground && webView != null && !webViewPaused) {
            webViewPaused = true;
            webView.onPause();
            webView.pauseTimers();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        isInBackground = false;
        if (webView != null) {
            if (webViewPaused) {
                webView.resumeTimers();
                webView.onResume();
                webViewPaused = false;
            }
            webView.evaluateJavascript(
                    "window.__androidBgPause && window.__androidBgPause(false)",
                    null);
        }
        applySystemBars();
    }

    @Override
    protected void onDestroy() {
        if (syncOverlayController != null) {
            syncOverlayController.destroy();
            syncOverlayController = null;
        }
        if (filePathCallback != null) {
            filePathCallback.onReceiveValue(null);
            filePathCallback = null;
        }
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
