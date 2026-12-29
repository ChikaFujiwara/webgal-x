package com.webgal.android.shell;

import android.content.Context;
import android.webkit.WebResourceResponse;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 本地游戏资源存储与 WebView 请求分发层。
 * 资源存放在应用私有目录 {@code game_root/} 下，同步状态保存在外层的 TSV 状态文件与增量日志中。
 */
public final class AssetStorage {
    private static final Pattern RANGE_PATTERN = Pattern.compile("bytes=(\\d*)-(\\d*)");

    public static final class ManifestEntry {
        public final String path;
        public final long size;
        public final String hash;

        public ManifestEntry(@NonNull String path, long size, @NonNull String hash) {
            this.path = path;
            this.size = size;
            this.hash = hash;
        }
    }

    private final File baseDir;
    private final File gameRoot;
    private final String gameRootCanonical;
    private final File stateFile;
    private final File journalFile;

    public AssetStorage(@NonNull Context context) {
        File ext = context.getExternalFilesDir(null);
        this.baseDir = (ext != null) ? ext : context.getFilesDir();
        this.gameRoot = new File(baseDir, "game_root");
        ensureDirAndNoMedia(baseDir);
        ensureDirAndNoMedia(gameRoot);

        String canonical;
        try {
            canonical = gameRoot.getCanonicalPath();
        } catch (IOException e) {
            canonical = gameRoot.getAbsolutePath();
        }
        this.gameRootCanonical = canonical;
        this.stateFile = new File(baseDir, "local-sync-state.tsv");
        this.journalFile = new File(baseDir, "local-sync-journal.tsv");
    }

    private static void ensureDirAndNoMedia(@NonNull File dir) {
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        File nomedia = new File(dir, ".nomedia");
        if (!nomedia.exists()) {
            try {
                //noinspection ResultOfMethodCallIgnored
                nomedia.createNewFile();
            } catch (IOException ignored) {
            }
        }
    }

    @NonNull
    public File getGameRoot() {
        return gameRoot;
    }

    public boolean hasPlayableGame() {
        File index = new File(gameRoot, "index.html");
        return index.isFile() && index.length() > 0;
    }

    @Nullable
    public File resolveSafeFile(@Nullable String relativePath) {
        if (relativePath == null || relativePath.isEmpty()) {
            return null;
        }
        if (relativePath.indexOf('\0') >= 0 || relativePath.indexOf('\\') >= 0) {
            return null;
        }
        if (relativePath.startsWith("/")) {
            return null;
        }
        String[] parts = relativePath.split("/", -1);
        for (String part : parts) {
            if (part.isEmpty() || ".".equals(part) || "..".equals(part)) {
                return null;
            }
        }
        File target = new File(gameRoot, relativePath.replace('/', File.separatorChar));
        try {
            String targetCanonical = target.getCanonicalPath();
            if (!targetCanonical.startsWith(gameRootCanonical + File.separator)) {
                return null;
            }
            return target;
        } catch (IOException e) {
            return null;
        }
    }

    @NonNull
    public synchronized Map<String, ManifestEntry> loadLocalState() {
        Map<String, ManifestEntry> state = new HashMap<>(4096);
        readTsvInto(stateFile, state);
        readTsvInto(journalFile, state);
        return state;
    }

    private static void readTsvInto(@NonNull File file, @NonNull Map<String, ManifestEntry> out) {
        if (!file.isFile()) {
            return;
        }
        try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(new FileInputStream(file), StandardCharsets.UTF_8), 32768)) {
            String line;
            while ((line = reader.readLine()) != null) {
                if (line.isEmpty()) continue;
                int tab1 = line.indexOf('\t');
                if (tab1 <= 0) continue;
                int tab2 = line.indexOf('\t', tab1 + 1);
                if (tab2 <= tab1 + 1) continue;
                String path = line.substring(0, tab1);
                String sizeStr = line.substring(tab1 + 1, tab2);
                String hash = line.substring(tab2 + 1);
                if (hash.isEmpty()) continue;
                try {
                    long size = Long.parseLong(sizeStr);
                    out.put(path, new ManifestEntry(path, size, hash));
                } catch (NumberFormatException ignored) {
                }
            }
        } catch (IOException ignored) {
        }
    }

    public synchronized void appendJournal(@NonNull List<ManifestEntry> entries) throws IOException {
        if (entries.isEmpty()) return;
        try (BufferedWriter writer = new BufferedWriter(
                new OutputStreamWriter(new FileOutputStream(journalFile, true), StandardCharsets.UTF_8), 16384)) {
            for (ManifestEntry entry : entries) {
                if (entry.path.indexOf('\t') >= 0 || entry.path.indexOf('\n') >= 0) {
                    continue;
                }
                writer.write(entry.path);
                writer.write('\t');
                writer.write(Long.toString(entry.size));
                writer.write('\t');
                writer.write(entry.hash);
                writer.write('\n');
            }
            writer.flush();
        }
    }

    public synchronized void saveCleanState(@NonNull Map<String, ManifestEntry> state) throws IOException {
        File tmp = new File(baseDir, "local-sync-state.tsv.tmp");
        try (BufferedWriter writer = new BufferedWriter(
                new OutputStreamWriter(new FileOutputStream(tmp, false), StandardCharsets.UTF_8), 32768)) {
            for (ManifestEntry entry : state.values()) {
                if (entry.path.indexOf('\t') >= 0 || entry.path.indexOf('\n') >= 0) {
                    continue;
                }
                writer.write(entry.path);
                writer.write('\t');
                writer.write(Long.toString(entry.size));
                writer.write('\t');
                writer.write(entry.hash);
                writer.write('\n');
            }
            writer.flush();
        }
        if (stateFile.exists() && !tmp.renameTo(stateFile)) {
            //noinspection ResultOfMethodCallIgnored
            stateFile.delete();
            if (!tmp.renameTo(stateFile)) {
                throw new IOException("无法写入本地状态文件: " + stateFile.getAbsolutePath());
            }
        } else if (!stateFile.exists() && !tmp.renameTo(stateFile)) {
            throw new IOException("无法重命名状态文件: " + tmp.getAbsolutePath());
        }
        if (journalFile.exists()) {
            //noinspection ResultOfMethodCallIgnored
            journalFile.delete();
        }
    }

    public boolean deleteLocalFile(@NonNull String relativePath) {
        File file = resolveSafeFile(relativePath);
        if (file == null || !file.exists()) {
            return false;
        }
        boolean deleted = file.delete();
        if (deleted) {
            File parent = file.getParentFile();
            while (parent != null && !parent.equals(gameRoot)) {
                String[] children = parent.list();
                if (children == null || children.length > 0) {
                    break;
                }
                //noinspection ResultOfMethodCallIgnored
                parent.delete();
                parent = parent.getParentFile();
            }
        }
        return deleted;
    }

    @Nullable
    public WebResourceResponse serveLocalFile(
            @NonNull String assetPath, @Nullable Map<String, String> reqHeaders) {
        File file = resolveSafeFile(assetPath);
        if (file == null || !file.isFile()) {
            return null;
        }

        String lower = assetPath.toLowerCase(Locale.ROOT);
        String mimeType = guessMimeType(lower);
        String encoding = isTextMime(mimeType) ? "UTF-8" : null;

        String rangeHeader = findHeaderIgnoreCase(reqHeaders, "range");
        if (rangeHeader != null || lower.endsWith(".mp4")) {
            try {
                return serveRangeFile(file, mimeType, encoding, rangeHeader);
            } catch (IOException e) {
                return null;
            }
        }

        try {
            long totalLength = file.length();
            Map<String, String> headers = buildResponseHeaders(file, totalLength, totalLength, mimeType);
            InputStream stream = new BufferedInputStream(new FileInputStream(file), 32768);
            return new WebResourceResponse(mimeType, encoding, 200, "OK", headers, stream);
        } catch (IOException e) {
            return null;
        }
    }

    @NonNull
    private WebResourceResponse serveRangeFile(
            @NonNull File file,
            @NonNull String mimeType,
            @Nullable String encoding,
            @Nullable String rangeHeader) throws IOException {
        final long totalLength = file.length();
        if (totalLength == 0) {
            Map<String, String> headers = buildResponseHeaders(file, 0, 0, mimeType);
            return new WebResourceResponse(mimeType, encoding, 200, "OK", headers, new FileInputStream(file));
        }

        long start = 0;
        long end = totalLength - 1;
        boolean isPartial = false;

        if (rangeHeader != null) {
            Matcher m = RANGE_PATTERN.matcher(rangeHeader.trim());
            if (m.find()) {
                String startStr = m.group(1);
                String endStr = m.group(2);
                if (startStr != null && !startStr.isEmpty()) {
                    start = Long.parseLong(startStr);
                    if (endStr != null && !endStr.isEmpty()) {
                        end = Math.min(totalLength - 1, Long.parseLong(endStr));
                    }
                    isPartial = true;
                } else if (endStr != null && !endStr.isEmpty()) {
                    long suffix = Long.parseLong(endStr);
                    start = Math.max(0, totalLength - suffix);
                    isPartial = true;
                }
            }
        }

        if (start < 0 || start >= totalLength || end < start) {
            Map<String, String> errHeaders = new HashMap<>();
            errHeaders.put("Content-Range", "bytes */" + totalLength);
            errHeaders.put("Cache-Control", "no-store");
            errHeaders.put("Access-Control-Allow-Origin", "*");
            return new WebResourceResponse(
                    mimeType, encoding, 416, "Range Not Satisfiable", errHeaders, null);
        }

        final RandomAccessFile raf = new RandomAccessFile(file, "r");
        final long rangeStart = start;
        final long contentLength = end - start + 1;
        final boolean partial = isPartial;
        InputStream bounded = new InputStream() {
            private long pendingSkip = partial ? rangeStart : 0;
            private boolean positioned = !partial || rangeStart == 0;
            private long left = contentLength;

            private void ensurePositioned() throws IOException {
                if (!positioned) {
                    raf.seek(rangeStart);
                    positioned = true;
                    pendingSkip = 0;
                }
            }

            @Override
            public long skip(long n) throws IOException {
                if (n <= 0) return 0;
                long skipped = 0;
                if (pendingSkip > 0) {
                    long absorb = Math.min(n, pendingSkip);
                    pendingSkip -= absorb;
                    skipped += absorb;
                    n -= absorb;
                    if (pendingSkip == 0) {
                        raf.seek(rangeStart);
                        positioned = true;
                    }
                    if (n <= 0) return skipped;
                }
                ensurePositioned();
                if (left <= 0) return skipped;
                long advance = Math.min(n, left);
                raf.seek(raf.getFilePointer() + advance);
                left -= advance;
                return skipped + advance;
            }

            @Override
            public int read() throws IOException {
                ensurePositioned();
                if (left <= 0) return -1;
                int b = raf.read();
                if (b != -1) left--;
                return b;
            }

            @Override
            public int read(@NonNull byte[] b, int off, int len) throws IOException {
                ensurePositioned();
                if (left <= 0) return -1;
                int toRead = (int) Math.min(len, left);
                int n = raf.read(b, off, toRead);
                if (n > 0) left -= n;
                return n;
            }

            @Override
            public void close() throws IOException {
                raf.close();
            }
        };

        Map<String, String> headers = buildResponseHeaders(file, totalLength, contentLength, mimeType);
        if (isPartial) {
            headers.put("Content-Range", "bytes " + start + "-" + end + "/" + totalLength);
            return new WebResourceResponse(mimeType, encoding, 206, "Partial Content", headers, bounded);
        }
        return new WebResourceResponse(mimeType, encoding, 200, "OK", headers, bounded);
    }

    @NonNull
    private static Map<String, String> buildResponseHeaders(
            @NonNull File file, long totalLength, long contentLength, @NonNull String mimeType) {
        Map<String, String> headers = new HashMap<>();
        headers.put("Accept-Ranges", "bytes");
        headers.put("Content-Length", String.valueOf(contentLength));
        headers.put("Access-Control-Allow-Origin", "*");
        if (isMediaMime(mimeType)) {
            headers.put("Cache-Control", "private, max-age=3600");
            long lastModified = file.lastModified();
            headers.put("ETag", "\"" + totalLength + "-" + lastModified + "\"");
            headers.put("Last-Modified", formatHttpDate(lastModified));
        } else {
            headers.put("Cache-Control", "no-store");
        }
        return headers;
    }

    private static boolean isMediaMime(@NonNull String mimeType) {
        return mimeType.startsWith("audio/") || mimeType.startsWith("video/");
    }

    @NonNull
    private static String formatHttpDate(long epochMs) {
        SimpleDateFormat sdf = new SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss 'GMT'", Locale.US);
        sdf.setTimeZone(TimeZone.getTimeZone("GMT"));
        return sdf.format(new Date(epochMs));
    }

    @Nullable
    private static String findHeaderIgnoreCase(
            @Nullable Map<String, String> headers, @NonNull String targetKey) {
        if (headers == null) return null;
        for (Map.Entry<String, String> entry : headers.entrySet()) {
            if (targetKey.equalsIgnoreCase(entry.getKey())) {
                return entry.getValue();
            }
        }
        return null;
    }

    @NonNull
    private static String guessMimeType(@NonNull String lowerPath) {
        if (lowerPath.endsWith(".html") || lowerPath.endsWith(".htm")) return "text/html";
        if (lowerPath.endsWith(".js") || lowerPath.endsWith(".mjs")) return "application/javascript";
        if (lowerPath.endsWith(".css")) return "text/css";
        if (lowerPath.endsWith(".json")) return "application/json";
        if (lowerPath.endsWith(".ogg") || lowerPath.endsWith(".oga") || lowerPath.endsWith(".opus")) return "audio/ogg";
        if (lowerPath.endsWith(".mp3")) return "audio/mpeg";
        if (lowerPath.endsWith(".m4a")) return "audio/mp4";
        if (lowerPath.endsWith(".aac")) return "audio/aac";
        if (lowerPath.endsWith(".flac")) return "audio/flac";
        if (lowerPath.endsWith(".wav")) return "audio/wav";
        if (lowerPath.endsWith(".mp4")) return "video/mp4";
        if (lowerPath.endsWith(".webm")) return "video/webm";
        if (lowerPath.endsWith(".webp")) return "image/webp";
        if (lowerPath.endsWith(".png")) return "image/png";
        if (lowerPath.endsWith(".jpg") || lowerPath.endsWith(".jpeg")) return "image/jpeg";
        if (lowerPath.endsWith(".gif")) return "image/gif";
        if (lowerPath.endsWith(".svg")) return "image/svg+xml";
        if (lowerPath.endsWith(".ico")) return "image/x-icon";
        if (lowerPath.endsWith(".otf")) return "font/otf";
        if (lowerPath.endsWith(".ttf")) return "font/ttf";
        if (lowerPath.endsWith(".woff")) return "font/woff";
        if (lowerPath.endsWith(".woff2")) return "font/woff2";
        if (lowerPath.endsWith(".wasm")) return "application/wasm";
        if (lowerPath.endsWith(".txt") || lowerPath.endsWith(".scss")) return "text/plain";
        return "application/octet-stream";
    }

    private static boolean isTextMime(@NonNull String mimeType) {
        return mimeType.startsWith("text/")
                || "application/javascript".equals(mimeType)
                || "application/json".equals(mimeType)
                || "image/svg+xml".equals(mimeType);
    }
}
