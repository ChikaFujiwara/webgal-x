package com.webgal.android.shell;

import android.os.Handler;
import android.os.Looper;
import android.util.JsonReader;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.DataInputStream;
import java.io.EOFException;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;
import java.util.zip.GZIPInputStream;

/**
 * 局域网 manifest 差量同步引擎。
 * 流程：拉取 /sync-manifest.json -> 与本地 TSV 状态和磁盘长度比对差量 ->
 * 按批（最多 400 文件或 32 MiB）3 路并发请求 /sync-bundle 流式写入并逐批记录断点日志 ->
 * 清理远端已删除文件并固化最终状态。
 */
public final class SyncEngine {
    private static final int MAX_BATCH_FILES = 400;
    private static final long MAX_BATCH_BYTES = 32L * 1024 * 1024;
    private static final int WORKER_THREADS = 3;
    private static final int IO_BUFFER_SIZE = 64 * 1024;

    public static final class SyncSummary {
        public final int downloadedFiles;
        public final int deletedFiles;
        public final int skippedFiles;
        public final long downloadedBytes;
        public final long elapsedMs;
        public final String appName;

        public SyncSummary(
                int downloadedFiles,
                int deletedFiles,
                int skippedFiles,
                long downloadedBytes,
                long elapsedMs,
                @NonNull String appName) {
            this.downloadedFiles = downloadedFiles;
            this.deletedFiles = deletedFiles;
            this.skippedFiles = skippedFiles;
            this.downloadedBytes = downloadedBytes;
            this.elapsedMs = elapsedMs;
            this.appName = appName;
        }
    }

    public interface SyncListener {
        void onPhase(@NonNull String phase);

        void onProgress(
                int doneFiles,
                int totalFiles,
                long doneBytes,
                long totalBytes,
                long speedBytesPerSec,
                @NonNull String currentFile);

        void onFinished(@NonNull SyncSummary summary);

        void onError(@NonNull String errorMessage);
    }

    private static final class RemoteManifest {
        String applicationId = "";
        String appName = "";
        final List<AssetStorage.ManifestEntry> files = new ArrayList<>(4096);
    }

    private final AssetStorage storage;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final AtomicBoolean cancelled = new AtomicBoolean(false);
    private final AtomicBoolean running = new AtomicBoolean(false);
    private final Object mkdirLock = new Object();
    private volatile Thread workerRootThread;

    public SyncEngine(@NonNull AssetStorage storage) {
        this.storage = storage;
    }

    public boolean isRunning() {
        return running.get();
    }

    public void cancel() {
        cancelled.set(true);
    }

    @NonNull
    public static String normalizeBaseUrl(@NonNull String rawUrl) {
        String trimmed = rawUrl.trim();
        while (trimmed.endsWith("/")) {
            trimmed = trimmed.substring(0, trimmed.length() - 1);
        }
        if (!trimmed.isEmpty()
                && !trimmed.startsWith("http://")
                && !trimmed.startsWith("https://")) {
            trimmed = "http://" + trimmed;
        }
        return trimmed;
    }

    public void startSync(@NonNull String rawBaseUrl, @NonNull SyncListener listener) {
        if (!running.compareAndSet(false, true)) {
            return;
        }
        cancelled.set(false);

        final String baseUrl = normalizeBaseUrl(rawBaseUrl);
        if (baseUrl.isEmpty()) {
            running.set(false);
            postError(listener, "请输入局域网同步服务地址（例如 http://192.168.1.100:8765）");
            return;
        }

        workerRootThread = new Thread(() -> {
            long startMs = System.currentTimeMillis();
            try {
                runSyncInternal(baseUrl, listener, startMs);
            } catch (InterruptedException e) {
                postError(listener, "同步已取消");
            } catch (Exception e) {
                if (cancelled.get()) {
                    postError(listener, "同步已取消");
                } else {
                    String msg = e.getMessage();
                    postError(listener, (msg != null && !msg.isEmpty()) ? msg : e.getClass().getSimpleName());
                }
            } finally {
                running.set(false);
            }
        }, "WebGAL-SyncCoordinator");
        workerRootThread.start();
    }

    private void runSyncInternal(
            @NonNull String baseUrl,
            @NonNull SyncListener listener,
            long startMs) throws Exception {
        postPhase(listener, "正在拉取远端资源清单...");
        RemoteManifest remote = fetchManifest(baseUrl);
        checkCancelled();

        if (!remote.applicationId.isEmpty()
                && !remote.applicationId.equals(BuildConfig.APPLICATION_ID)) {
            throw new IOException(
                    "服务器游戏包名不匹配: " + remote.applicationId
                            + "（当前壳: " + BuildConfig.APPLICATION_ID + "）");
        }

        postPhase(listener, "正在比对本地资源差异（共 " + remote.files.size() + " 个文件）...");
        final Map<String, AssetStorage.ManifestEntry> localState = storage.loadLocalState();

        List<AssetStorage.ManifestEntry> toDownload = new ArrayList<>();
        Set<String> remotePaths = new HashSet<>(remote.files.size() * 2);
        long totalDownloadBytes = 0L;

        for (AssetStorage.ManifestEntry entry : remote.files) {
            remotePaths.add(entry.path);
            AssetStorage.ManifestEntry local = localState.get(entry.path);
            if (local != null
                    && local.size == entry.size
                    && local.hash.equals(entry.hash)) {
                File diskFile = storage.resolveSafeFile(entry.path);
                if (diskFile != null && diskFile.isFile() && diskFile.length() == entry.size) {
                    continue;
                }
            }
            toDownload.add(entry);
            totalDownloadBytes += entry.size;
        }

        List<String> toDelete = new ArrayList<>();
        for (String existingPath : localState.keySet()) {
            if (!remotePaths.contains(existingPath)) {
                toDelete.add(existingPath);
            }
        }

        int skippedCount = remote.files.size() - toDownload.size();
        if (toDownload.isEmpty() && toDelete.isEmpty()) {
            storage.saveCleanState(localState);
            long elapsed = System.currentTimeMillis() - startMs;
            postFinished(listener, new SyncSummary(
                    0, 0, skippedCount, 0L, elapsed, remote.appName));
            return;
        }

        final int totalDownloadFiles = toDownload.size();
        final long finalTotalBytes = totalDownloadBytes;
        final ConcurrentLinkedQueue<List<AssetStorage.ManifestEntry>> batches =
                buildBatches(toDownload);

        final AtomicInteger doneFiles = new AtomicInteger(0);
        final AtomicLong doneBytes = new AtomicLong(0L);
        final AtomicLong lastEmitMs = new AtomicLong(0L);
        final AtomicLong speedWindowStartMs = new AtomicLong(System.currentTimeMillis());
        final AtomicLong speedWindowBytes = new AtomicLong(0L);
        final AtomicLong currentSpeedBps = new AtomicLong(0L);
        final AtomicReference<String> latestFile = new AtomicReference<>("");
        final AtomicReference<Throwable> firstError = new AtomicReference<>();

        if (!batches.isEmpty()) {
            postPhase(listener, "正在下载差量文件（" + totalDownloadFiles + " 个文件，分 "
                    + batches.size() + " 批）...");
            postProgress(listener, 0, totalDownloadFiles, 0L, finalTotalBytes, 0L, "");

            int threads = Math.min(WORKER_THREADS, batches.size());
            ExecutorService pool = Executors.newFixedThreadPool(threads);
            List<Future<?>> futures = new ArrayList<>(threads);
            try {
                for (int i = 0; i < threads; i++) {
                    futures.add(pool.submit(() -> {
                        List<AssetStorage.ManifestEntry> batch;
                        while (!cancelled.get() && firstError.get() == null && (batch = batches.poll()) != null) {
                            try {
                                downloadBatch(
                                        baseUrl,
                                        batch,
                                        localState,
                                        doneFiles,
                                        doneBytes,
                                        totalDownloadFiles,
                                        finalTotalBytes,
                                        lastEmitMs,
                                        speedWindowStartMs,
                                        speedWindowBytes,
                                        currentSpeedBps,
                                        latestFile,
                                        listener);
                            } catch (Throwable t) {
                                firstError.compareAndSet(null, t);
                                cancelled.set(true);
                                break;
                            }
                        }
                    }));
                }
                for (Future<?> f : futures) {
                    f.get();
                }
            } finally {
                pool.shutdownNow();
            }

            Throwable err = firstError.get();
            if (err != null) {
                if (err instanceof Exception) throw (Exception) err;
                throw new IOException(err);
            }
            checkCancelled();
        }

        if (!toDelete.isEmpty()) {
            postPhase(listener, "正在清理已移除的旧资源（" + toDelete.size() + " 个）...");
            for (String delPath : toDelete) {
                checkCancelled();
                storage.deleteLocalFile(delPath);
                localState.remove(delPath);
            }
        }

        storage.saveCleanState(localState);
        long elapsed = System.currentTimeMillis() - startMs;
        postFinished(listener, new SyncSummary(
                totalDownloadFiles,
                toDelete.size(),
                skippedCount,
                doneBytes.get(),
                elapsed,
                remote.appName));
    }

    @NonNull
    private static ConcurrentLinkedQueue<List<AssetStorage.ManifestEntry>> buildBatches(
            @NonNull List<AssetStorage.ManifestEntry> entries) {
        ConcurrentLinkedQueue<List<AssetStorage.ManifestEntry>> queue = new ConcurrentLinkedQueue<>();
        List<AssetStorage.ManifestEntry> current = new ArrayList<>();
        long currentBytes = 0L;
        for (AssetStorage.ManifestEntry entry : entries) {
            if (!current.isEmpty()
                    && (current.size() >= MAX_BATCH_FILES || currentBytes + entry.size > MAX_BATCH_BYTES)) {
                queue.add(current);
                current = new ArrayList<>();
                currentBytes = 0L;
            }
            current.add(entry);
            currentBytes += entry.size;
        }
        if (!current.isEmpty()) {
            queue.add(current);
        }
        return queue;
    }

    @NonNull
    private RemoteManifest fetchManifest(@NonNull String baseUrl) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL(baseUrl + "/sync-manifest.json").openConnection();
        conn.setRequestMethod("GET");
        conn.setConnectTimeout(8000);
        conn.setReadTimeout(60000);
        conn.setRequestProperty("Accept-Encoding", "gzip");
        conn.setUseCaches(false);

        try {
            int code = conn.getResponseCode();
            if (code != HttpURLConnection.HTTP_OK) {
                throw new IOException("获取清单失败: HTTP " + code);
            }
            InputStream rawStream = new BufferedInputStream(conn.getInputStream(), 65536);
            String encoding = conn.getContentEncoding();
            InputStream decoded = (encoding != null && encoding.toLowerCase().contains("gzip"))
                    ? new GZIPInputStream(rawStream, 32768)
                    : rawStream;

            RemoteManifest manifest = new RemoteManifest();
            try (JsonReader reader = new JsonReader(new InputStreamReader(decoded, StandardCharsets.UTF_8))) {
                reader.beginObject();
                while (reader.hasNext()) {
                    checkCancelled();
                    String name = reader.nextName();
                    if ("applicationId".equals(name)) {
                        manifest.applicationId = reader.nextString();
                    } else if ("appName".equals(name)) {
                        manifest.appName = reader.nextString();
                    } else if ("files".equals(name)) {
                        reader.beginArray();
                        while (reader.hasNext()) {
                            String p = "";
                            long s = -1L;
                            String h = "";
                            reader.beginObject();
                            while (reader.hasNext()) {
                                String k = reader.nextName();
                                if ("p".equals(k)) {
                                    p = reader.nextString();
                                } else if ("s".equals(k)) {
                                    s = reader.nextLong();
                                } else if ("h".equals(k)) {
                                    h = reader.nextString();
                                } else {
                                    reader.skipValue();
                                }
                            }
                            reader.endObject();
                            if (!p.isEmpty() && s >= 0 && !h.isEmpty()) {
                                manifest.files.add(new AssetStorage.ManifestEntry(p, s, h));
                            }
                        }
                        reader.endArray();
                    } else {
                        reader.skipValue();
                    }
                }
                reader.endObject();
            }
            return manifest;
        } finally {
            conn.disconnect();
        }
    }

    private void downloadBatch(
            @NonNull String baseUrl,
            @NonNull List<AssetStorage.ManifestEntry> batch,
            @NonNull Map<String, AssetStorage.ManifestEntry> sharedState,
            @NonNull AtomicInteger doneFiles,
            @NonNull AtomicLong doneBytes,
            int totalFiles,
            long totalBytes,
            @NonNull AtomicLong lastEmitMs,
            @NonNull AtomicLong speedWindowStartMs,
            @NonNull AtomicLong speedWindowBytes,
            @NonNull AtomicLong currentSpeedBps,
            @NonNull AtomicReference<String> latestFile,
            @NonNull SyncListener listener) throws IOException {
        Map<String, AssetStorage.ManifestEntry> expectedMap = new HashMap<>(batch.size() * 2);
        StringBuilder jsonBody = new StringBuilder(batch.size() * 48 + 16);
        jsonBody.append("{\"paths\":[");
        for (int i = 0; i < batch.size(); i++) {
            AssetStorage.ManifestEntry entry = batch.get(i);
            expectedMap.put(entry.path, entry);
            if (i > 0) jsonBody.append(',');
            appendJsonString(jsonBody, entry.path);
        }
        jsonBody.append("]}");
        byte[] bodyBytes = jsonBody.toString().getBytes(StandardCharsets.UTF_8);

        HttpURLConnection conn = (HttpURLConnection) new URL(baseUrl + "/sync-bundle").openConnection();
        conn.setRequestMethod("POST");
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(120000);
        conn.setDoOutput(true);
        conn.setUseCaches(false);
        conn.setFixedLengthStreamingMode(bodyBytes.length);
        conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");

        try {
            try (OutputStream os = conn.getOutputStream()) {
                os.write(bodyBytes);
                os.flush();
            }

            int code = conn.getResponseCode();
            if (code != HttpURLConnection.HTTP_OK) {
                throw new IOException("下载资源批次失败: HTTP " + code);
            }

            DataInputStream dis = new DataInputStream(
                    new BufferedInputStream(conn.getInputStream(), IO_BUFFER_SIZE));
            byte[] magic = new byte[4];
            dis.readFully(magic);
            if (magic[0] != 'W' || magic[1] != 'G' || magic[2] != 'B' || magic[3] != '1') {
                throw new IOException("服务端返回了无效的 WGB1 数据帧");
            }

            byte[] buffer = new byte[IO_BUFFER_SIZE];
            List<AssetStorage.ManifestEntry> completedEntries = new ArrayList<>(batch.size());

            while (true) {
                checkCancelled();
                int pathLen = dis.readInt();
                if (pathLen == 0) {
                    break;
                }
                if (pathLen < 0 || pathLen > 8192) {
                    throw new IOException("无效路径长度: " + pathLen);
                }
                byte[] pathBytes = new byte[pathLen];
                dis.readFully(pathBytes);
                String relPath = new String(pathBytes, StandardCharsets.UTF_8);
                long fileSize = dis.readLong();
                if (fileSize < 0) {
                    throw new IOException("无效文件长度: " + relPath);
                }

                AssetStorage.ManifestEntry expected = expectedMap.get(relPath);
                if (expected == null) {
                    throw new IOException("收到未请求的文件: " + relPath);
                }
                File target = storage.resolveSafeFile(relPath);
                if (target == null) {
                    throw new IOException("非法目标路径: " + relPath);
                }

                File parent = target.getParentFile();
                if (parent != null && !parent.exists()) {
                    synchronized (mkdirLock) {
                        if (!parent.exists() && !parent.mkdirs()) {
                            throw new IOException("无法创建目录: " + parent.getAbsolutePath());
                        }
                    }
                }

                latestFile.set(relPath);
                File partFile = new File(parent, target.getName() + ".part");
                boolean writeOk = false;
                try (OutputStream fos = new BufferedOutputStream(new FileOutputStream(partFile, false), IO_BUFFER_SIZE)) {
                    long remaining = fileSize;
                    while (remaining > 0) {
                        checkCancelled();
                        int toRead = (int) Math.min(buffer.length, remaining);
                        int n = dis.read(buffer, 0, toRead);
                        if (n == -1) {
                            throw new EOFException("流提前结束: " + relPath);
                        }
                        fos.write(buffer, 0, n);
                        remaining -= n;
                        long totalDone = doneBytes.addAndGet(n);
                        speedWindowBytes.addAndGet(n);
                        maybeEmitProgress(
                                listener,
                                doneFiles.get(),
                                totalFiles,
                                totalDone,
                                totalBytes,
                                lastEmitMs,
                                speedWindowStartMs,
                                speedWindowBytes,
                                currentSpeedBps,
                                latestFile);
                    }
                    fos.flush();
                    writeOk = true;
                } finally {
                    if (!writeOk && partFile.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        partFile.delete();
                    }
                }

                if (target.exists() && !partFile.renameTo(target)) {
                    //noinspection ResultOfMethodCallIgnored
                    target.delete();
                    if (!partFile.renameTo(target)) {
                        throw new IOException("无法替换目标文件: " + relPath);
                    }
                } else if (!target.exists() && !partFile.renameTo(target)) {
                    throw new IOException("无法写入目标文件: " + relPath);
                }

                int finishedCount = doneFiles.incrementAndGet();
                completedEntries.add(new AssetStorage.ManifestEntry(
                        relPath, fileSize, expected.hash));
                maybeEmitProgress(
                        listener,
                        finishedCount,
                        totalFiles,
                        doneBytes.get(),
                        totalBytes,
                        lastEmitMs,
                        speedWindowStartMs,
                        speedWindowBytes,
                        currentSpeedBps,
                        latestFile);
            }

            synchronized (sharedState) {
                for (AssetStorage.ManifestEntry entry : completedEntries) {
                    sharedState.put(entry.path, entry);
                }
            }
            storage.appendJournal(completedEntries);
        } finally {
            conn.disconnect();
        }
    }

    private void maybeEmitProgress(
            @NonNull SyncListener listener,
            int doneFiles,
            int totalFiles,
            long doneBytes,
            long totalBytes,
            @NonNull AtomicLong lastEmitMs,
            @NonNull AtomicLong speedWindowStartMs,
            @NonNull AtomicLong speedWindowBytes,
            @NonNull AtomicLong currentSpeedBps,
            @NonNull AtomicReference<String> latestFile) {
        long now = System.currentTimeMillis();
        long prevEmit = lastEmitMs.get();
        if (doneFiles < totalFiles && now - prevEmit < 100) {
            return;
        }
        if (!lastEmitMs.compareAndSet(prevEmit, now)) {
            return;
        }

        long winStart = speedWindowStartMs.get();
        long winElapsed = now - winStart;
        if (winElapsed >= 500) {
            long bytes = speedWindowBytes.getAndSet(0L);
            speedWindowStartMs.set(now);
            currentSpeedBps.set((bytes * 1000L) / Math.max(1L, winElapsed));
        }
        postProgress(
                listener,
                doneFiles,
                totalFiles,
                doneBytes,
                totalBytes,
                currentSpeedBps.get(),
                latestFile.get());
    }

    private void checkCancelled() throws IOException {
        if (cancelled.get()) {
            throw new IOException("同步已取消");
        }
    }

    private void postPhase(@NonNull SyncListener listener, @NonNull String phase) {
        mainHandler.post(() -> listener.onPhase(phase));
    }

    private void postProgress(
            @NonNull SyncListener listener,
            int doneFiles,
            int totalFiles,
            long doneBytes,
            long totalBytes,
            long speedBps,
            @NonNull String currentFile) {
        mainHandler.post(() -> listener.onProgress(
                doneFiles, totalFiles, doneBytes, totalBytes, speedBps, currentFile));
    }

    private void postFinished(@NonNull SyncListener listener, @NonNull SyncSummary summary) {
        mainHandler.post(() -> listener.onFinished(summary));
    }

    private void postError(@NonNull SyncListener listener, @NonNull String error) {
        mainHandler.post(() -> listener.onError(error));
    }

    private static void appendJsonString(@NonNull StringBuilder sb, @NonNull String value) {
        sb.append('"');
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            switch (c) {
                case '"':
                    sb.append("\\\"");
                    break;
                case '\\':
                    sb.append("\\\\");
                    break;
                case '\b':
                    sb.append("\\b");
                    break;
                case '\f':
                    sb.append("\\f");
                    break;
                case '\n':
                    sb.append("\\n");
                    break;
                case '\r':
                    sb.append("\\r");
                    break;
                case '\t':
                    sb.append("\\t");
                    break;
                default:
                    if (c < 0x20) {
                        sb.append(String.format("\\u%04x", (int) c));
                    } else {
                        sb.append(c);
                    }
                    break;
            }
        }
        sb.append('"');
    }
}
