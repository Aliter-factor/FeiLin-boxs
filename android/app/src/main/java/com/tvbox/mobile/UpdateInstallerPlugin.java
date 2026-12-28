package com.tvbox.mobile;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 应用内更新：用系统 DownloadManager 下载 APK，下载完成后拉起系统安装界面。
 * - 下载任务 ID 落盘到 SharedPreferences：页面重新进入、WebView 重载、App 重开后
 *   getStatus 都能拿到同一个任务的实时进度；
 * - install 幂等：同一版本正在下载 / 已下载完成时直接复用，不会重复 enqueue 新任务；
 * - 支持主地址失败自动切备用地址（如 GitHub 直连失败时走国内代理）。
 */
@CapacitorPlugin(name = "UpdateInstaller")
public class UpdateInstallerPlugin extends Plugin {

    private static final String PREFS = "feilin_update";
    private static final String K_ID = "downloadId";
    private static final String K_VERSION = "version";
    private static final String K_FALLBACK = "fallbackUrl";
    private static final String K_USED_FALLBACK = "usedFallback";
    private static final String K_FAILED = "lastFailed";
    private static final String K_ERROR = "lastError";

    private long downloadId = -1;
    private String version = "";
    private String fallbackUrl = "";
    private boolean usedFallback = false;
    private boolean lastFailed = false;
    private String lastError = "";
    private BroadcastReceiver receiver;

    @Override
    public void load() {
        super.load();
        Activity activity = getActivity();
        if (activity != null) {
            restoreState(activity);
            registerReceiver(activity);
        }
    }

    private SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private void restoreState(Context context) {
        try {
            SharedPreferences sp = prefs(context);
            downloadId = sp.getLong(K_ID, -1);
            version = sp.getString(K_VERSION, "");
            fallbackUrl = sp.getString(K_FALLBACK, "");
            usedFallback = sp.getBoolean(K_USED_FALLBACK, false);
            lastFailed = sp.getBoolean(K_FAILED, false);
            lastError = sp.getString(K_ERROR, "");
        } catch (Throwable ignored) {
            /* ignore */
        }
    }

    private void saveState(Context context) {
        try {
            prefs(context).edit()
                .putLong(K_ID, downloadId)
                .putString(K_VERSION, version == null ? "" : version)
                .putString(K_FALLBACK, fallbackUrl == null ? "" : fallbackUrl)
                .putBoolean(K_USED_FALLBACK, usedFallback)
                .putBoolean(K_FAILED, lastFailed)
                .putString(K_ERROR, lastError == null ? "" : lastError)
                .apply();
        } catch (Throwable ignored) {
            /* ignore */
        }
    }

    @PluginMethod
    public void install(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.trim().isEmpty()) {
            call.reject("缺少 APK 下载地址");
            return;
        }
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("无法获取当前界面");
            return;
        }
        DownloadManager dm = (DownloadManager) activity.getSystemService(Context.DOWNLOAD_SERVICE);
        if (dm == null) {
            call.reject("系统下载服务不可用");
            return;
        }
        final String primary = url.trim();
        final String fallback = call.getString("fallbackUrl", "");
        final String requestedVersion = call.getString("version", "");
        activity.runOnUiThread(() -> {
            try {
                restoreState(activity);
                registerReceiver(activity);

                boolean sameVersion = requestedVersion == null || requestedVersion.isEmpty()
                    || requestedVersion.equals(version);
                if (downloadId >= 0 && sameVersion) {
                    JSObject existing = queryStatus(activity, dm, 0);
                    String st = existing.getString("state", "idle");
                    if ("downloading".equals(st) || "pending".equals(st) || "paused".equals(st)) {
                        existing.put("reused", true);
                        call.resolve(existing);
                        return;
                    }
                    if ("done".equals(st)) {
                        launchInstaller(activity, dm, downloadId);
                        existing.put("reused", true);
                        call.resolve(existing);
                        return;
                    }
                    // failed / idle：移除旧任务，按本次参数重新下载
                    try {
                        if (downloadId >= 0) dm.remove(downloadId);
                    } catch (Throwable ignored) {
                        /* ignore */
                    }
                    downloadId = -1;
                } else if (downloadId >= 0) {
                    // 版本变化：取消旧任务，下载新版本
                    try {
                        dm.remove(downloadId);
                    } catch (Throwable ignored) {
                        /* ignore */
                    }
                    downloadId = -1;
                }

                version = requestedVersion == null ? "" : requestedVersion.trim();
                fallbackUrl = fallback == null ? "" : fallback.trim();
                usedFallback = false;
                lastFailed = false;
                lastError = "";

                String fileName = "feilin-update-" + System.currentTimeMillis() + ".apk";
                downloadId = enqueue(activity, dm, primary, version, fileName);
                if (downloadId < 0) {
                    lastFailed = true;
                    lastError = "系统下载服务无法创建下载任务";
                    saveState(activity);
                    call.reject(lastError);
                    return;
                }
                saveState(activity);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("reused", false);
                ret.put("downloadId", downloadId);
                ret.put("version", version);
                ret.put("state", "pending");
                call.resolve(ret);
            } catch (Exception err) {
                lastFailed = true;
                lastError = String.valueOf(err.getMessage());
                saveState(activity);
                call.reject("下载失败：" + err.getMessage());
            }
        });
    }

    private long enqueue(Activity activity, DownloadManager dm, String url, String ver, String fileName) {
        DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
        request.setTitle("菲林放映室更新" + (ver != null && !ver.isEmpty() ? " v" + ver : ""));
        request.setDescription("正在下载新版本安装包");
        request.setMimeType("application/vnd.android.package-archive");
        request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
        try {
            request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName);
        } catch (Throwable err) {
            request.setDestinationInExternalFilesDir(activity, Environment.DIRECTORY_DOWNLOADS, fileName);
        }
        request.setAllowedOverMetered(true);
        request.setAllowedOverRoaming(false);
        return dm.enqueue(request);
    }

    private boolean tryFallback(Activity activity, DownloadManager dm) {
        if (usedFallback || fallbackUrl == null || fallbackUrl.trim().isEmpty()) return false;
        usedFallback = true;
        try {
            if (downloadId >= 0) {
                try {
                    dm.remove(downloadId);
                } catch (Throwable ignored) {
                    /* ignore */
                }
            }
            String fileName = "feilin-update-" + System.currentTimeMillis() + ".apk";
            long newId = enqueue(activity, dm, fallbackUrl.trim(), version, fileName);
            if (newId < 0) {
                lastFailed = true;
                lastError = "备用下载地址创建任务失败";
                saveState(activity);
                return false;
            }
            downloadId = newId;
            lastFailed = false;
            lastError = "";
            saveState(activity);
            return true;
        } catch (Throwable err) {
            lastFailed = true;
            lastError = "备用下载地址不可用";
            saveState(activity);
            return false;
        }
    }

    private void registerReceiver(Activity activity) {
        if (receiver != null) return;
        receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (!DownloadManager.ACTION_DOWNLOAD_COMPLETE.equals(intent.getAction())) return;
                long id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1);
                Activity act = getActivity();
                if (act == null) return;
                restoreState(act);
                if (id != downloadId) return;
                DownloadManager dm = (DownloadManager) act.getSystemService(Context.DOWNLOAD_SERVICE);
                if (dm == null) return;
                if (isSuccessful(dm, id)) {
                    lastFailed = false;
                    lastError = "";
                    saveState(act);
                    launchInstaller(act, dm, id);
                    return;
                }
                // 主地址失败时自动切备用地址（例如 gh-proxy 镜像）
                if (tryFallback(act, dm)) return;
                lastFailed = true;
                lastError = "下载失败，请检查网络或稍后重试";
                saveState(act);
            }
        };
        IntentFilter filter = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            activity.registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED);
        } else {
            activity.registerReceiver(receiver, filter);
        }
    }

    private void launchInstaller(Activity activity, DownloadManager dm, long id) {
        Uri uri = dm.getUriForDownloadedFile(id);
        if (uri == null) return;
        Intent install = new Intent(Intent.ACTION_VIEW);
        install.setDataAndType(uri, "application/vnd.android.package-archive");
        install.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            install.setClipData(ClipData.newRawUri("apk", uri));
        } catch (Throwable ignored) {
            /* ignore */
        }
        try {
            activity.startActivity(install);
        } catch (Exception ignored) {
            /* 部分 ROM 拦截安装界面时只能依赖下载通知手动点开 */
        }
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("state", lastFailed ? "failed" : "idle");
            ret.put("progress", 0);
            if (lastFailed) ret.put("error", lastError);
            call.resolve(ret);
            return;
        }
        DownloadManager dm = (DownloadManager) activity.getSystemService(Context.DOWNLOAD_SERVICE);
        if (dm == null) {
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("state", "failed");
            ret.put("progress", 0);
            ret.put("error", "系统下载服务不可用");
            call.resolve(ret);
            return;
        }
        restoreState(activity);
        JSObject ret = queryStatus(activity, dm, 0);
        call.resolve(ret);
    }

    private JSObject queryStatus(Activity activity, DownloadManager dm, int depth) {
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("version", version == null ? "" : version);
        ret.put("downloadId", downloadId);
        if (downloadId < 0) {
            ret.put("state", lastFailed ? "failed" : "idle");
            ret.put("progress", 0);
            if (lastFailed) ret.put("error", lastError);
            return ret;
        }
        DownloadManager.Query query = new DownloadManager.Query().setFilterById(downloadId);
        try (Cursor cursor = dm.query(query)) {
            if (cursor == null || !cursor.moveToFirst()) {
                downloadId = -1;
                saveState(activity);
                ret.put("downloadId", -1);
                ret.put("state", lastFailed ? "failed" : "idle");
                ret.put("progress", 0);
                if (lastFailed) ret.put("error", lastError);
                return ret;
            }
            int status = cursor.getInt(cursor.getColumnIndex(DownloadManager.COLUMN_STATUS));
            long done = cursor.getLong(cursor.getColumnIndex(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
            long total = cursor.getLong(cursor.getColumnIndex(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
            if (status == DownloadManager.STATUS_FAILED) {
                if (depth < 2 && tryFallback(activity, dm)) {
                    return queryStatus(activity, dm, depth + 1);
                }
                String reason = cursor.getString(cursor.getColumnIndex(DownloadManager.COLUMN_REASON));
                lastFailed = true;
                lastError = lastError == null || lastError.isEmpty()
                    ? "下载失败（错误码 " + reason + "），请检查网络或稍后重试"
                    : lastError;
                saveState(activity);
                ret.put("state", "failed");
                ret.put("status", status);
                ret.put("bytes", done);
                ret.put("total", total);
                ret.put("progress", 0);
                ret.put("error", lastError);
                return ret;
            }
            String state = "downloading";
            if (status == DownloadManager.STATUS_SUCCESSFUL) {
                state = "done";
                lastFailed = false;
                lastError = "";
                saveState(activity);
            } else if (status == DownloadManager.STATUS_PENDING) state = "pending";
            else if (status == DownloadManager.STATUS_PAUSED) state = "paused";
            ret.put("state", state);
            ret.put("status", status);
            ret.put("bytes", done);
            ret.put("total", total);
            ret.put("progress", total > 0 ? Math.min(1.0, (double) done / total) : ("done".equals(state) ? 1.0 : 0));
            if (lastFailed && "failed".equals(state)) ret.put("error", lastError);
        } catch (Throwable err) {
            ret.put("state", "failed");
            ret.put("progress", 0);
            ret.put("error", String.valueOf(err.getMessage()));
        }
        return ret;
    }

    private boolean isSuccessful(DownloadManager dm, long id) {
        DownloadManager.Query query = new DownloadManager.Query().setFilterById(id);
        try (Cursor cursor = dm.query(query)) {
            if (cursor == null || !cursor.moveToFirst()) return false;
            int status = cursor.getInt(cursor.getColumnIndex(DownloadManager.COLUMN_STATUS));
            return status == DownloadManager.STATUS_SUCCESSFUL;
        } catch (Exception err) {
            return false;
        }
    }

    private void unregister() {
        if (receiver == null) return;
        Activity activity = getActivity();
        if (activity != null) {
            try {
                activity.unregisterReceiver(receiver);
            } catch (Exception ignored) {
                /* 未注册时忽略 */
            }
        }
        receiver = null;
    }

    @Override
    protected void handleOnDestroy() {
        unregister();
        super.handleOnDestroy();
    }
}