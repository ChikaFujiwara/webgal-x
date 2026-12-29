package com.webgal.android.shell;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.text.InputType;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.InputMethodManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;

import java.util.Locale;

/**
 * 原生差量同步覆盖层（无需额外 XML 资源文件），支持首启全量拉取与游戏内返回键唤起热更。
 */
public final class SyncOverlayController {
    private static final String PREFS_NAME = "webgal_sync";
    private static final String KEY_SERVER_URL = "server_url";

    public interface HostCallback {
        void onEnterGame(boolean forceReload);
    }

    private final Context context;
    private final AssetStorage storage;
    private final SyncEngine engine;
    private final HostCallback hostCallback;
    private final SharedPreferences prefs;

    private final FrameLayout rootOverlay;
    private final EditText urlInput;
    private final ProgressBar progressBar;
    private final TextView statusText;
    private final TextView statsText;
    private final TextView fileText;
    private final TextView errorText;
    private final Button syncButton;
    private final Button cancelButton;
    private final Button enterGameButton;

    private boolean gameLoadedOnce = false;

    public SyncOverlayController(
            @NonNull Context context,
            @NonNull AssetStorage storage,
            @NonNull HostCallback hostCallback) {
        this.context = context;
        this.storage = storage;
        this.engine = new SyncEngine(storage);
        this.hostCallback = hostCallback;
        this.prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);

        this.rootOverlay = new FrameLayout(context);
        this.rootOverlay.setBackgroundColor(0xE8101218);
        this.rootOverlay.setClickable(true);
        this.rootOverlay.setFocusable(true);

        ScrollView scrollView = new ScrollView(context);
        scrollView.setFillViewport(true);
        FrameLayout.LayoutParams scrollLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        rootOverlay.addView(scrollView, scrollLp);

        LinearLayout outerCenter = new LinearLayout(context);
        outerCenter.setOrientation(LinearLayout.VERTICAL);
        outerCenter.setGravity(Gravity.CENTER);
        outerCenter.setPadding(dp(20), dp(24), dp(20), dp(24));
        scrollView.addView(outerCenter, new ScrollView.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        LinearLayout card = new LinearLayout(context);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(22), dp(20), dp(22), dp(20));
        GradientDrawable cardBg = new GradientDrawable();
        cardBg.setColor(0xFF1A1E29);
        cardBg.setCornerRadius(dp(14));
        cardBg.setStroke(dp(1), 0xFF2E3648);
        card.setBackground(cardBg);

        int maxCardWidth = Math.min(dp(560),
                context.getResources().getDisplayMetrics().widthPixels - dp(32));
        LinearLayout.LayoutParams cardLp = new LinearLayout.LayoutParams(
                Math.max(dp(280), maxCardWidth), ViewGroup.LayoutParams.WRAP_CONTENT);
        outerCenter.addView(card, cardLp);

        TextView titleView = new TextView(context);
        titleView.setText(BuildConfig.GAME_DISPLAY_NAME);
        titleView.setTextColor(Color.WHITE);
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        titleView.setTypeface(Typeface.DEFAULT_BOLD);
        card.addView(titleView);

        TextView subtitleView = new TextView(context);
        subtitleView.setText("局域网差量资源同步（manifest.json 模式）");
        subtitleView.setTextColor(0xFF9AA7BD);
        subtitleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        subtitleView.setPadding(0, dp(4), 0, dp(14));
        card.addView(subtitleView);

        TextView urlLabel = new TextView(context);
        urlLabel.setText("同步服务端地址（PC 端运行 sync_server.py 后显示的地址）");
        urlLabel.setTextColor(0xFFC9D2E3);
        urlLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        urlLabel.setPadding(0, 0, 0, dp(6));
        card.addView(urlLabel);

        this.urlInput = new EditText(context);
        this.urlInput.setSingleLine(true);
        this.urlInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        this.urlInput.setTextColor(Color.WHITE);
        this.urlInput.setHintTextColor(0xFF6B778D);
        this.urlInput.setHint("http://192.168.1.100:8765");
        this.urlInput.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        this.urlInput.setPadding(dp(12), dp(10), dp(12), dp(10));
        GradientDrawable inputBg = new GradientDrawable();
        inputBg.setColor(0xFF10131B);
        inputBg.setCornerRadius(dp(8));
        inputBg.setStroke(dp(1), 0xFF343D52);
        this.urlInput.setBackground(inputBg);
        String savedUrl = prefs.getString(KEY_SERVER_URL, "");
        if (savedUrl != null && !savedUrl.isEmpty()) {
            this.urlInput.setText(savedUrl);
        } else if (!BuildConfig.DEFAULT_SYNC_URL.isEmpty()) {
            this.urlInput.setText(BuildConfig.DEFAULT_SYNC_URL);
        }
        card.addView(this.urlInput, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        this.progressBar = new ProgressBar(
                context, null, android.R.attr.progressBarStyleHorizontal);
        this.progressBar.setMax(1000);
        this.progressBar.setProgress(0);
        LinearLayout.LayoutParams pbLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(8));
        pbLp.topMargin = dp(16);
        pbLp.bottomMargin = dp(10);
        card.addView(this.progressBar, pbLp);

        this.statusText = new TextView(context);
        this.statusText.setTextColor(0xFFE5EAF5);
        this.statusText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        card.addView(this.statusText);

        this.statsText = new TextView(context);
        this.statsText.setTextColor(0xFF9AA7BD);
        this.statsText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        this.statsText.setPadding(0, dp(4), 0, 0);
        card.addView(this.statsText);

        this.fileText = new TextView(context);
        this.fileText.setTextColor(0xFF7B879D);
        this.fileText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        this.fileText.setSingleLine(true);
        this.fileText.setEllipsize(TextUtils.TruncateAt.MIDDLE);
        this.fileText.setPadding(0, dp(4), 0, 0);
        card.addView(this.fileText);

        this.errorText = new TextView(context);
        this.errorText.setTextColor(0xFFFF7A7A);
        this.errorText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        this.errorText.setPadding(0, dp(8), 0, 0);
        this.errorText.setVisibility(View.GONE);
        card.addView(this.errorText);

        LinearLayout btnRow = new LinearLayout(context);
        btnRow.setOrientation(LinearLayout.HORIZONTAL);
        btnRow.setGravity(Gravity.END);
        LinearLayout.LayoutParams rowLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rowLp.topMargin = dp(18);
        card.addView(btnRow, rowLp);

        this.cancelButton = makeButton("取消", 0xFF394256, Color.WHITE);
        this.cancelButton.setVisibility(View.GONE);
        LinearLayout.LayoutParams cancelLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        cancelLp.rightMargin = dp(10);
        btnRow.addView(this.cancelButton, cancelLp);

        this.enterGameButton = makeButton("进入游戏", 0xFF2B6CB0, Color.WHITE);
        LinearLayout.LayoutParams enterLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        enterLp.rightMargin = dp(10);
        btnRow.addView(this.enterGameButton, enterLp);

        this.syncButton = makeButton("检查并同步", 0xFF2F855A, Color.WHITE);
        btnRow.addView(this.syncButton, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        this.syncButton.setOnClickListener(v -> triggerSync());
        this.cancelButton.setOnClickListener(v -> engine.cancel());
        this.enterGameButton.setOnClickListener(v -> {
            if (!engine.isRunning() && storage.hasPlayableGame()) {
                hide();
                hostCallback.onEnterGame(!gameLoadedOnce);
            }
        });

        refreshIdleState();
    }

    @NonNull
    public View getView() {
        return rootOverlay;
    }

    public boolean isVisible() {
        return rootOverlay.getVisibility() == View.VISIBLE;
    }

    public boolean isSyncing() {
        return engine.isRunning();
    }

    public void setGameLoadedOnce(boolean loaded) {
        this.gameLoadedOnce = loaded;
        refreshIdleState();
    }

    public void show() {
        refreshIdleState();
        rootOverlay.setVisibility(View.VISIBLE);
    }

    public void hide() {
        hideKeyboard();
        rootOverlay.setVisibility(View.GONE);
    }

    public void destroy() {
        engine.cancel();
    }

    private void refreshIdleState() {
        boolean playable = storage.hasPlayableGame();
        boolean syncing = engine.isRunning();
        syncButton.setEnabled(!syncing);
        syncButton.setAlpha(syncing ? 0.5f : 1.0f);
        urlInput.setEnabled(!syncing);
        cancelButton.setVisibility(syncing ? View.VISIBLE : View.GONE);
        enterGameButton.setVisibility((!syncing && playable) ? View.VISIBLE : View.GONE);
        enterGameButton.setText(gameLoadedOnce ? "返回游戏" : "进入游戏");

        if (!syncing && statusText.getText().length() == 0) {
            if (playable) {
                statusText.setText("本地已就绪，可点击「检查并同步」获取脚本或资源更新");
            } else {
                statusText.setText("本地尚无游戏资源，请先在 PC 启动同步服务后点击「检查并同步」");
            }
        }
    }

    private void triggerSync() {
        if (engine.isRunning()) return;
        hideKeyboard();

        String rawUrl = urlInput.getText().toString();
        String normalized = SyncEngine.normalizeBaseUrl(rawUrl);
        if (normalized.isEmpty()) {
            errorText.setText("请填写有效地址，例如 http://192.168.1.100:8765");
            errorText.setVisibility(View.VISIBLE);
            return;
        }
        urlInput.setText(normalized);
        prefs.edit().putString(KEY_SERVER_URL, normalized).apply();

        errorText.setVisibility(View.GONE);
        progressBar.setIndeterminate(true);
        statusText.setText("正在连接同步服务端...");
        statsText.setText("");
        fileText.setText("");

        syncButton.setEnabled(false);
        syncButton.setAlpha(0.5f);
        urlInput.setEnabled(false);
        cancelButton.setVisibility(View.VISIBLE);
        enterGameButton.setVisibility(View.GONE);

        engine.startSync(normalized, new SyncEngine.SyncListener() {
            @Override
            public void onPhase(@NonNull String phase) {
                statusText.setText(phase);
            }

            @Override
            public void onProgress(
                    int doneFiles,
                    int totalFiles,
                    long doneBytes,
                    long totalBytes,
                    long speedBytesPerSec,
                    @NonNull String currentFile) {
                progressBar.setIndeterminate(false);
                int permille = 0;
                if (totalBytes > 0) {
                    permille = (int) Math.min(1000L, (doneBytes * 1000L) / totalBytes);
                } else if (totalFiles > 0) {
                    permille = Math.min(1000, (doneFiles * 1000) / totalFiles);
                }
                progressBar.setProgress(permille);

                String stats = String.format(
                        Locale.US,
                        "%d / %d 文件   %s / %s   %s/s",
                        doneFiles,
                        totalFiles,
                        formatBytes(doneBytes),
                        formatBytes(totalBytes),
                        formatBytes(speedBytesPerSec));
                statsText.setText(stats);
                fileText.setText(currentFile);
            }

            @Override
            public void onFinished(@NonNull SyncEngine.SyncSummary summary) {
                progressBar.setIndeterminate(false);
                progressBar.setProgress(1000);
                double sec = summary.elapsedMs / 1000.0;
                String msg = String.format(
                        Locale.US,
                        "同步完成：更新 %d 个，删除 %d 个，跳过 %d 个（耗时 %.1fs）",
                        summary.downloadedFiles,
                        summary.deletedFiles,
                        summary.skippedFiles,
                        sec);
                statusText.setText(msg);
                statsText.setText("本次传输 " + formatBytes(summary.downloadedBytes));
                fileText.setText("");
                errorText.setVisibility(View.GONE);
                refreshIdleState();

                if (storage.hasPlayableGame()) {
                    boolean changed = summary.downloadedFiles > 0 || summary.deletedFiles > 0;
                    if (changed || !gameLoadedOnce) {
                        Toast.makeText(context, msg, Toast.LENGTH_SHORT).show();
                        hide();
                        hostCallback.onEnterGame(changed || !gameLoadedOnce);
                    }
                }
            }

            @Override
            public void onError(@NonNull String errorMessage) {
                progressBar.setIndeterminate(false);
                statusText.setText("同步未完成");
                errorText.setText(errorMessage);
                errorText.setVisibility(View.VISIBLE);
                refreshIdleState();
            }
        });
    }

    @NonNull
    private Button makeButton(@NonNull String label, int bgColor, int textColor) {
        Button btn = new Button(context);
        btn.setText(label);
        btn.setTextColor(textColor);
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        btn.setAllCaps(false);
        btn.setPadding(dp(16), dp(8), dp(16), dp(8));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(bgColor);
        bg.setCornerRadius(dp(8));
        btn.setBackground(bg);
        return btn;
    }

    private void hideKeyboard() {
        InputMethodManager imm = (InputMethodManager) context.getSystemService(Context.INPUT_METHOD_SERVICE);
        if (imm != null) {
            imm.hideSoftInputFromWindow(urlInput.getWindowToken(), 0);
        }
    }

    private int dp(int value) {
        float density = context.getResources().getDisplayMetrics().density;
        return Math.round(value * density);
    }

    @NonNull
    private static String formatBytes(long bytes) {
        if (bytes < 1024) return bytes + " B";
        double kb = bytes / 1024.0;
        if (kb < 1024.0) return String.format(Locale.US, "%.1f KB", kb);
        double mb = kb / 1024.0;
        if (mb < 1024.0) return String.format(Locale.US, "%.2f MB", mb);
        double gb = mb / 1024.0;
        return String.format(Locale.US, "%.2f GB", gb);
    }
}
