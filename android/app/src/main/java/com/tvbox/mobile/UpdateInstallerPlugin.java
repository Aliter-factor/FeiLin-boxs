package com.tvbox.mobile;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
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
 * - 支持主地址失败自动切备用地址（如 GitHub 直连失败时走国内代理）
 * - 提供 getStatus 轮询下载进度，界面可以显示进度条
 * 首次安装时系统会询问是否允许本应用安装未知来源应用。
 */
@CapacitorPlugin(name = "UpdateInstaller")
public class UpdateInstallerPlugin extends Plugin {

    private long downloadId = -1;
    private String fallbackUrl = "";
    private boolean usedFallback = false;
    private boolean lastFailed = false;
    private String lastError = "";
    private BroadcastReceiver receiver;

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
        final String version = call.getString("version", "");
        activity.runOnUiThread(() -> {
            try {
                fallbackUrl = fallback == null ? "" : fallback.trim();
                usedFallback = false;
                lastFailed = false;
                lastError = "";
                listenForCompletion(activity, dm);
                downloadId = enqueue(activity, dm, primary, version);
                if (downloadId < 0) {
                    call.reject("系统下载服务无法创建下载任务");
                    return;
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("downloadId", downloadId);
                call.resolve(ret);
            } catch (Exception err) {
                lastFailed = true;
                lastError = String.valueOf(err.getMessage());
                call.reject("下载失败：" + err.getMessage());
            }
        });
    }

    private long enqueue(Activity activity, DownloadManager dm, String url, String version) {
        String fileName = "feilin-update-" + System.currentTimeMillis() + ".apk";
        DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
        request.setTitle("菲林放映室更新" + (version != null && !version.isEmpty() ? " v" + version : ""));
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

    private void listenForCompletion(Activity activity, DownloadManager dm) {
        unregister(activity);
        receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (!DownloadManager.ACTION_DOWNLOAD_COMPLETE.equals(intent.getAction())) return;
                long id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1);
                if (id != downloadId) return;
                if (isSuccessful(dm, id)) {
                    lastFailed = false;
                    Uri uri = dm.getUriForDownloadedFile(id);
                    if (uri == null) return;
                    Intent install = new Intent(Intent.ACTION_VIEW);
                    install.setDataAndType(uri, "application/vnd.android.package-archive");
                    install.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    try {
                        activity.startActivity(install);
                    } catch (Exception ignored) {
                        /* 部分 ROM 拦截安装界面时只能依赖下载通知手动点开 */
                    }
                    return;
                }
                // 主地址失败时自动切备用地址（例如 gh-proxy 镜像）
                if (!usedFallback && fallbackUrl != null && !fallbackUrl.isEmpty()) {
                    usedFallback = true;
                    try {
                        downloadId = enqueue(activity, dm, fallbackUrl, "");
                        return;
                    } catch (Throwable ignored) {
                        /* fallthrough */
                    }
                }
                lastFailed = true;
                lastError = "下载失败，请检查网络或稍后重试";
            }
        };
        IntentFilter filter = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            activity.registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED);
        } else {
            activity.registerReceiver(receiver, filter);
        }
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        Activity activity = getActivity();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        if (activity == null || downloadId < 0) {
            ret.put("state", lastFailed ? "failed" : "idle");
            ret.put("progress", 0);
            if (lastFailed) ret.put("error", lastError);
            call.resolve(ret);
            return;
        }
        DownloadManager dm = (DownloadManager) activity.getSystemService(Context.DOWNLOAD_SERVICE);
        if (dm == null) {
            ret.put("state", "failed");
            call.resolve(ret);
            return;
        }
        DownloadManager.Query query = new DownloadManager.Query().setFilterById(downloadId);
        try (Cursor cursor = dm.query(query)) {
            if (cursor == null || !cursor.moveToFirst()) {
                ret.put("state", lastFailed ? "failed" : "idle");
                call.resolve(ret);
                return;
            }
            int status = cursor.getInt(cursor.getColumnIndex(DownloadManager.COLUMN_STATUS));
            long done = cursor.getLong(cursor.getColumnIndex(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
            long total = cursor.getLong(cursor.getColumnIndex(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
            String state = "downloading";
            if (status == DownloadManager.STATUS_SUCCESSFUL) state = "done";
            else if (status == DownloadManager.STATUS_FAILED) state = "failed";
            else if (status == DownloadManager.STATUS_PENDING) state = "pending";
            else if (status == DownloadManager.STATUS_PAUSED) state = "paused";
            ret.put("state", state);
            ret.put("status", status);
            ret.put("bytes", done);
            ret.put("total", total);
            ret.put("progress", total > 0 ? Math.min(1.0, (double) done / total) : 0);
            if (lastFailed && "failed".equals(state)) ret.put("error", lastError);
        } catch (Throwable err) {
            ret.put("state", "failed");
            ret.put("error", String.valueOf(err.getMessage()));
        }
        call.resolve(ret);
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

    private void unregister(Activity activity) {
        if (receiver == null) return;
        try {
            activity.unregisterReceiver(receiver);
        } catch (Exception ignored) {
            /* 未注册时忽略 */
        }
        receiver = null;
    }

    @Override
    protected void handleOnDestroy() {
        Activity activity = getActivity();
        if (activity != null) unregister(activity);
        super.handleOnDestroy();
    }
}