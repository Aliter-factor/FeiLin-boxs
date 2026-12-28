package com.tvbox.mobile;

import android.app.Activity;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;

/**
 * 应用内更新下载：
 * - 多镜像并发测速：同时探测国内镜像和 GitHub 直连，只保留能快速返回数据的源，并按实测速度排序；
 * - 多线程分片下载：HTTP Range 把 APK 拆成 1MB 分片，6 条连接并行拉取，分片轮询分配到可用镜像；
 * - 某个镜像失败或整体速度过慢时自动切换/剔除，GitHub 直连仅作为兜底；
 * - 状态持久化到 SharedPreferences，页面重进 / WebView 重载后仍能读取同一任务的进度；
 * - 下载完成后通过 FileProvider 拉起系统安装界面；重复点击同一版本复用进行中的下载。
 */
@CapacitorPlugin(name = "UpdateInstaller")
public class UpdateInstallerPlugin extends Plugin {

    private static final String PREFS = "feilin_update";
    private static final String K_STATE = "state";
    private static final String K_VERSION = "version";
    private static final String K_BYTES = "bytes";
    private static final String K_TOTAL = "total";
    private static final String K_ERROR = "error";
    private static final String K_FILE = "file";

    private static final int CONNECT_TIMEOUT_MS = 6000;
    private static final int READ_TIMEOUT_MS = 12000;
    private static final int THREADS = 8;
    private static final int CHUNK_SIZE = 512 * 1024;
    private static final long SLOW_WINDOW_MS = 5000;
    private static final long SLOW_MIN_BYTES = 300 * 1024;

    private final Object lock = new Object();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private volatile String state = "idle";
    private volatile String version = "";
    private volatile String error = "";
    private volatile String filePath = "";
    private volatile long bytes = 0;
    private volatile long total = 0;
    private volatile DownloadJob job = null;

    @Override
    public void load() {
        super.load();
        Activity activity = getActivity();
        if (activity != null) restoreState(activity);
    }

    private SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private void restoreState(Context context) {
        try {
            SharedPreferences sp = prefs(context);
            state = sp.getString(K_STATE, "idle");
            version = sp.getString(K_VERSION, "");
            error = sp.getString(K_ERROR, "");
            filePath = sp.getString(K_FILE, "");
            bytes = sp.getLong(K_BYTES, 0);
            total = sp.getLong(K_TOTAL, 0);
            if ("pending".equals(state) || "downloading".equals(state) || "paused".equals(state)) {
                state = "failed";
                error = "上次下载已中断，请点击重新下载";
                bytes = 0;
                saveState(context);
            }
        } catch (Throwable ignored) {
            /* ignore */
        }
    }

    private void saveState(Context context) {
        try {
            prefs(context).edit()
                .putString(K_STATE, state == null ? "idle" : state)
                .putString(K_VERSION, version == null ? "" : version)
                .putString(K_ERROR, error == null ? "" : error)
                .putString(K_FILE, filePath == null ? "" : filePath)
                .putLong(K_BYTES, bytes)
                .putLong(K_TOTAL, total)
                .apply();
        } catch (Throwable ignored) {
            /* ignore */
        }
    }

    private static List<String> readUrls(PluginCall call) {
        LinkedHashSet<String> set = new LinkedHashSet<>();
        try {
            JSArray arr = call.getArray("urls");
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    String u = arr.getString(i);
                    if (u != null && !u.trim().isEmpty()) set.add(u.trim());
                }
            }
        } catch (Throwable ignored) {
            /* ignore */
        }
        String primary = call.getString("url");
        if (primary != null && !primary.trim().isEmpty()) set.add(primary.trim());
        String fallback = call.getString("fallbackUrl");
        if (fallback != null && !fallback.trim().isEmpty()) set.add(fallback.trim());
        List<String> list = new ArrayList<>(set);
        // 镜像优先探测，GitHub 直连排最后作为兜底
        list.sort((a, b) -> Boolean.compare(isDirectGitHub(b), isDirectGitHub(a)));
        return list;
    }

    private static boolean isDirectGitHub(String url) {
        try {
            String host = new URL(url).getHost().toLowerCase();
            return host.equals("github.com") || host.endsWith(".githubusercontent.com");
        } catch (Throwable ignored) {
            return false;
        }
    }

    @PluginMethod
    public void install(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("无法获取当前界面");
            return;
        }
        List<String> urls = readUrls(call);
        if (urls.isEmpty()) {
            call.reject("缺少 APK 下载地址");
            return;
        }
        final String requestedVersion = call.getString("version", "");
        final String ver = requestedVersion == null ? "" : requestedVersion.trim();

        synchronized (lock) {
            boolean sameVersion = ver.isEmpty() || ver.equals(version);
            DownloadJob current = job;
            if (current != null && current.isRunning()) {
                if (sameVersion) {
                    JSObject ret = snapshot();
                    ret.put("reused", true);
                    call.resolve(ret);
                    return;
                }
                current.cancel();
                job = null;
            }
            if (sameVersion && "done".equals(state) && !filePath.isEmpty() && new File(filePath).exists()) {
                launchInstaller(activity, new File(filePath));
                JSObject ret = snapshot();
                ret.put("reused", true);
                call.resolve(ret);
                return;
            }

            version = ver;
            state = "pending";
            error = "";
            bytes = 0;
            total = 0;
            File dir = new File(activity.getFilesDir(), "updates");
            if (!dir.exists()) dir.mkdirs();
            File target = new File(dir, "feilin-update-" + (ver.isEmpty() ? "latest" : ver) + ".apk");
            if (target.exists()) target.delete();
            filePath = target.getAbsolutePath();
            saveState(activity);

            final Context appCtx = activity.getApplicationContext();
            DownloadJob newJob = new DownloadJob(appCtx, urls, target);
            job = newJob;
            newJob.start();

            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("reused", false);
            ret.put("downloadId", 1);
            ret.put("version", version);
            ret.put("state", "pending");
            call.resolve(ret);
        }
    }

    private JSObject snapshot() {
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("version", version == null ? "" : version);
        ret.put("downloadId", "idle".equals(state) ? -1 : 1);
        ret.put("state", state);
        long b = Math.max(0, bytes);
        long t = Math.max(0, total);
        ret.put("bytes", b);
        ret.put("total", t);
        ret.put("progress", "done".equals(state) ? 1.0 : (t > 0 ? Math.min(1.0, (double) b / t) : 0));
        if (error != null && !error.isEmpty()) ret.put("error", error);
        return ret;
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        synchronized (lock) {
            DownloadJob current = job;
            if (current != null) {
                bytes = current.getBytes();
                long t = current.getTotal();
                if (t > 0) total = t;
                if (current.isRunning() && bytes > 0 && "pending".equals(state)) state = "downloading";
            }
            call.resolve(snapshot());
        }
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        Context ctx = getActivity() != null ? getActivity() : getContext();
        synchronized (lock) {
            DownloadJob current = job;
            job = null;
            if (current != null) {
                current.cancel();
                current.awaitStop(600);
            }
            if (filePath != null && !filePath.isEmpty()) {
                try {
                    new File(filePath + ".part").delete();
                    new File(filePath).delete();
                } catch (Throwable ignored) {
                    /* ignore */
                }
            }
            state = "idle";
            error = "";
            bytes = 0;
            total = 0;
            if (ctx != null) saveState(ctx);
            call.resolve(snapshot());
        }
    }

    private void launchInstaller(Activity activity, File file) {
        try {
            Uri uri = FileProvider.getUriForFile(activity, activity.getPackageName() + ".fileprovider", file);
            Intent install = new Intent(Intent.ACTION_VIEW);
            install.setDataAndType(uri, "application/vnd.android.package-archive");
            install.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            try {
                install.setClipData(ClipData.newRawUri("apk", uri));
            } catch (Throwable ignored) {
                /* ignore */
            }
            activity.startActivity(install);
        } catch (Throwable ignored) {
            /* 部分 ROM 拦截安装界面时，用户可在设置页点「重新安装」再次调起 */
        }
    }

    private static class Candidate {
        final String finalUrl;
        final long total;
        final long costMs;

        Candidate(String finalUrl, long total, long costMs) {
            this.finalUrl = finalUrl;
            this.total = total;
            this.costMs = costMs;
        }
    }

    private class DownloadJob {
        private final Context context;
        private final List<String> urls;
        private final File target;
        private final AtomicBoolean cancelled = new AtomicBoolean(false);
        private final AtomicBoolean running = new AtomicBoolean(false);
        private final AtomicLong doneBytes = new AtomicLong(0);
        private volatile long totalBytes = 0;
        private Thread thread;

        DownloadJob(Context context, List<String> urls, File target) {
            this.context = context;
            this.urls = urls;
            this.target = target;
        }

        boolean isRunning() {
            return running.get();
        }

        long getBytes() {
            return doneBytes.get();
        }

        long getTotal() {
            return totalBytes;
        }

        void cancel() {
            cancelled.set(true);
            Thread t = thread;
            if (t != null) t.interrupt();
        }

        void awaitStop(long ms) {
            Thread t = thread;
            if (t == null) return;
            try {
                t.join(ms);
            } catch (InterruptedException ignored) {
                /* ignore */
            }
        }

        void start() {
            running.set(true);
            thread = new Thread(this::run, "feilin-update-download");
            thread.setDaemon(true);
            thread.start();
        }

        private void publishProgress(long b, long t) {
            doneBytes.set(b);
            bytes = b;
            if (t > 0) {
                total = t;
                totalBytes = t;
            }
            if (b > 0 && "pending".equals(state)) {
                synchronized (lock) {
                    if ("pending".equals(state)) state = "downloading";
                }
            }
        }

        private void run() {
            String lastErr = "下载失败，请检查网络或稍后重试";
            try {
                List<Candidate> candidates = rankCandidates();
                if (candidates.isEmpty()) {
                    throw new IllegalStateException(lastErr);
                }
                long size = candidates.get(0).total;
                List<String> goodUrls = new ArrayList<>();
                List<Candidate> allCandidates = new ArrayList<>(candidates);
                while (!allCandidates.isEmpty()) {
                    Candidate c = allCandidates.remove(0);
                    if (size <= 0) size = c.total;
                    // 只合并大小一致的镜像，避免混用不同文件
                    if (c.total == size || c.total <= 0) {
                        if (!goodUrls.contains(c.finalUrl)) goodUrls.add(c.finalUrl);
                    }
                }
                if (goodUrls.isEmpty() || size <= 0) {
                    throw new IllegalStateException("下载源返回的文件信息异常");
                }
                total = size;
                totalBytes = size;
                File tmp = new File(target.getParentFile(), target.getName() + ".part");
                if (tmp.exists()) tmp.delete();
                downloadChunked(goodUrls, size, tmp);
                if (cancelled.get()) throw new IllegalStateException("已取消");
                if (target.exists()) target.delete();
                if (!tmp.renameTo(target)) {
                    try (InputStream in = new FileInputStream(tmp);
                         FileOutputStream out = new FileOutputStream(target)) {
                        byte[] buf = new byte[64 * 1024];
                        int n;
                        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                        out.flush();
                    }
                    tmp.delete();
                }
                finishSuccess();
                return;
            } catch (Throwable err) {
                if (!cancelled.get()) {
                    String msg = err.getMessage();
                    lastErr = (msg != null && !msg.isEmpty()) ? msg : "下载失败，请检查网络或稍后重试";
                }
            }
            running.set(false);
            if (cancelled.get()) {
                synchronized (lock) {
                    if (job == this) {
                        state = "idle";
                        error = "";
                        saveState(context);
                    }
                }
                return;
            }
            synchronized (lock) {
                if (job != this) return;
                state = "failed";
                error = lastErr;
                saveState(context);
            }
        }

        private void finishSuccess() {
            running.set(false);
            synchronized (lock) {
                if (job != this) return;
                state = "done";
                error = "";
                bytes = total > 0 ? total : target.length();
                total = bytes;
                saveState(context);
                try {
                    File dir = target.getParentFile();
                    File[] files = dir != null ? dir.listFiles() : null;
                    if (files != null) {
                        for (File f : files) {
                            if (f != null && !f.equals(target) && f.getName().endsWith(".apk")) f.delete();
                        }
                    }
                } catch (Throwable ignored) {
                    /* ignore */
                }
            }
            mainHandler.post(() -> {
                Activity act = getActivity();
                if (act != null && target.exists()) launchInstaller(act, target);
            });
        }

        /** 并发探测所有候选源（各读取 64KB 测速），只保留可用源并按耗时升序返回。 */
        private List<Candidate> rankCandidates() {
            final List<Candidate> ok = new ArrayList<>();
            final List<String> errors = new ArrayList<>();
            ExecutorService probePool = Executors.newFixedThreadPool(Math.min(4, Math.max(1, urls.size())));
            List<Future<Candidate>> futures = new ArrayList<>();
            for (final String url : urls) {
                futures.add(probePool.submit(() -> {
                    if (cancelled.get()) return null;
                    long[] meta = new long[2];
                    long t0 = System.currentTimeMillis();
                    String finalUrl = probe(url, meta);
                    long cost = System.currentTimeMillis() - t0;
                    if (meta[0] <= 0 || meta[1] != 1) {
                        throw new IllegalStateException("下载源不支持分片");
                    }
                    return new Candidate(finalUrl, meta[0], cost);
                }));
            }
            for (Future<Candidate> f : futures) {
                try {
                    Candidate c = f.get(6500, TimeUnit.MILLISECONDS);
                    if (c != null) ok.add(c);
                } catch (Throwable ignored) {
                    /* 该镜像不可用或太慢 */
                }
            }
            probePool.shutdownNow();
            if (ok.isEmpty()) {
                errors.add("所有下载源均不可用或速度过慢，请检查网络后重试");
            }
            ok.sort((a, b) -> Long.compare(a.costMs, b.costMs));
            return ok;
        }

        /**
         * 跟随重定向并实际读取最多 64KB 数据做测速；返回最终 URL，meta[0]=文件总大小，meta[1]=是否支持 Range。
         */
        private String probe(String url, long[] meta) throws Exception {
            URL current = new URL(url);
            for (int hops = 0; hops < 6; hops++) {
                HttpURLConnection conn = (HttpURLConnection) current.openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
                conn.setReadTimeout(4500);
                conn.setRequestMethod("GET");
                conn.setRequestProperty("Range", "bytes=0-65535");
                conn.setRequestProperty("Accept-Encoding", "identity");
                conn.setRequestProperty("User-Agent", "FeiLinBoxs-Android/1.2.33");
                int code = conn.getResponseCode();
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (loc == null || loc.isEmpty()) throw new IllegalStateException("重定向地址缺失");
                    current = new URL(current, loc);
                    continue;
                }
                if (code == 206) {
                    String cr = conn.getHeaderField("Content-Range");
                    long total = parseTotalFromContentRange(cr);
                    // 真正读取前 64KB 验证吞吐，慢源直接淘汰
                    long got = 0;
                    try (InputStream in = conn.getInputStream()) {
                        byte[] buf = new byte[16 * 1024];
                        int n;
                        while (got < 65536 && (n = in.read(buf)) > 0) got += n;
                    } finally {
                        conn.disconnect();
                    }
                    if (got <= 0) throw new IllegalStateException("下载源无响应");
                    meta[0] = total;
                    meta[1] = total > 0 ? 1 : 0;
                    return current.toString();
                }
                if (code == 200) {
                    long len = conn.getContentLengthLong();
                    meta[0] = len > 0 ? len : 0;
                    meta[1] = 0;
                    conn.disconnect();
                    throw new IllegalStateException("下载源不支持分片");
                }
                int errCode = code;
                conn.disconnect();
                throw new IllegalStateException("下载源返回 " + errCode);
            }
            throw new IllegalStateException("重定向次数过多");
        }

        private long parseTotalFromContentRange(String cr) {
            if (cr == null) return 0;
            int slash = cr.lastIndexOf('/');
            if (slash < 0 || slash >= cr.length() - 1) return 0;
            try {
                return Long.parseLong(cr.substring(slash + 1).trim());
            } catch (Throwable ignored) {
                return 0;
            }
        }

        private void downloadChunked(final List<String> finalUrls, final long size, final File tmp) throws Exception {
            final int chunkCount = (int) Math.ceil((double) size / CHUNK_SIZE);
            try (RandomAccessFile raf = new RandomAccessFile(tmp, "rw")) {
                raf.setLength(size);
            }
            final AtomicBoolean fatal = new AtomicBoolean(false);
            final AtomicLong downloaded = new AtomicLong(0);
            final ExecutorService pool = Executors.newFixedThreadPool(THREADS);
            final long startTs = System.currentTimeMillis();
            Thread progressThread = new Thread(() -> {
                while (!cancelled.get() && !fatal.get() && downloaded.get() < size) {
                    long b = downloaded.get();
                    publishProgress(b, size);
                    long elapsed = System.currentTimeMillis() - startTs;
                    if (elapsed >= SLOW_WINDOW_MS && b < SLOW_MIN_BYTES) {
                        fatal.set(true);
                        pool.shutdownNow();
                        break;
                    }
                    try {
                        Thread.sleep(300);
                    } catch (InterruptedException ie) {
                        break;
                    }
                }
                if (!cancelled.get() && !fatal.get()) publishProgress(Math.max(downloaded.get(), size), size);
            }, "feilin-update-progress");
            progressThread.setDaemon(true);
            progressThread.start();

            for (int i = 0; i < chunkCount; i++) {
                final int idx = i;
                pool.submit(() -> {
                    if (cancelled.get() || fatal.get()) return;
                    long start = (long) idx * CHUNK_SIZE;
                    long end = Math.min(size - 1, start + CHUNK_SIZE - 1);
                    Throwable last = null;
                    // 失败时轮换到其他可用镜像重试
                    int attempts = Math.min(4, Math.max(2, finalUrls.size() * 2));
                    for (int attempt = 0; attempt < attempts && !cancelled.get() && !fatal.get(); attempt++) {
                        String url = finalUrls.get((idx + attempt) % finalUrls.size());
                        HttpURLConnection conn = null;
                        try {
                            conn = openRange(url, start, end);
                            int code = conn.getResponseCode();
                            if (code != 206) throw new IllegalStateException("分片下载返回 " + code);
                            long gotChunk = 0;
                            try (InputStream in = new BufferedInputStream(conn.getInputStream(), 64 * 1024);
                                 RandomAccessFile raf = new RandomAccessFile(tmp, "rw")) {
                                raf.seek(start);
                                byte[] buf = new byte[64 * 1024];
                                int n;
                                while (!cancelled.get() && !fatal.get() && gotChunk < (end - start + 1)
                                    && (n = in.read(buf)) > 0) {
                                    long remain = (end - start + 1) - gotChunk;
                                    int w = (int) Math.min(n, remain);
                                    raf.write(buf, 0, w);
                                    gotChunk += w;
                                    long cur = downloaded.addAndGet(w);
                                    if (cur >= size) break;
                                }
                            }
                            if (gotChunk < (end - start + 1)) {
                                throw new IllegalStateException("分片不完整");
                            }
                            last = null;
                            return;
                        } catch (Throwable err) {
                            last = err;
                            if (conn != null) {
                                try {
                                    conn.disconnect();
                                } catch (Throwable ignored) {
                                    /* ignore */
                                }
                                conn = null;
                            }
                        }
                    }
                    if (last != null && !cancelled.get() && !fatal.get()) {
                        fatal.set(true);
                        pool.shutdownNow();
                    }
                });
            }
            pool.shutdown();
            if (!pool.awaitTermination(15, TimeUnit.MINUTES)) {
                fatal.set(true);
                pool.shutdownNow();
            }
            progressThread.interrupt();
            try {
                progressThread.join(1000);
            } catch (InterruptedException ignored) {
                /* ignore */
            }
            if (cancelled.get()) throw new IllegalStateException("已取消");
            if (fatal.get()) {
                long elapsed = System.currentTimeMillis() - startTs;
                if (elapsed >= SLOW_WINDOW_MS && downloaded.get() < SLOW_MIN_BYTES) {
                    throw new IllegalStateException("下载速度过慢，请检查网络后重试");
                }
                throw new IllegalStateException("下载失败，请稍后重试");
            }
            if (downloaded.get() < size || tmp.length() != size) {
                throw new IllegalStateException("下载不完整，请稍后重试");
            }
            publishProgress(size, size);
        }

        private HttpURLConnection openRange(String url, long start, long end) throws Exception {
            HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("Range", "bytes=" + start + "-" + end);
            conn.setRequestProperty("Accept-Encoding", "identity");
            conn.setRequestProperty("Connection", "keep-alive");
            conn.setRequestProperty("User-Agent", "FeiLinBoxs-Android/1.2.33");
            return conn;
        }
    }
}