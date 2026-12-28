package com.tvbox.mobile;

import android.app.Activity;
import android.content.pm.ActivityInfo;
import android.view.View;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 播放器 / 直播全屏：Capacitor 的 WebView 会取消 DOM 全屏请求，
 * 所以由 JS（src/fullscreen.js）触发这里的原生处理。
 *
 * enter()：锁到横屏传感器方向 + 沉浸式全屏（状态栏、导航栏都隐藏，铺满刘海区）；
 * exit()：恢复竖屏 + 普通内容页模式（状态栏回来、导航栏仍然隐藏）。
 */
@CapacitorPlugin(name = "Fullscreen")
public class FullscreenPlugin extends Plugin {

    @PluginMethod
    public void enter(PluginCall call) {
        final boolean landscape = call.getBoolean("landscape", Boolean.TRUE);
        final Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                SystemUi.applyFullscreen(activity);
                if (landscape) {
                    // Android 8.0 等部分 ROM 在非全屏/半透明窗口上请求方向会抛 IllegalStateException
                    try {
                        activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                    } catch (Throwable err) {
                        CrashLog.append(activity, "ORIENTATION_ENTER_ERROR", String.valueOf(err));
                    }
                }
                // 转屏完成后系统栏可能被系统重新放出来，稍后再压一次
                View decor = activity.getWindow().getDecorView();
                decor.postDelayed(() -> {
                    if (SystemUi.isFullscreen() && !activity.isFinishing() && !activity.isDestroyed()) {
                        SystemUi.applyFullscreen(activity);
                    }
                }, 450);
            } catch (Throwable err) {
                CrashLog.append(activity, "FULLSCREEN_ENTER_ERROR", String.valueOf(err));
            }
        });
        call.resolve();
    }

    @PluginMethod
    public void exit(PluginCall call) {
        final Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                SystemUi.applyNormal(activity);
                try {
                    activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
                } catch (Throwable err) {
                    CrashLog.append(activity, "ORIENTATION_EXIT_ERROR", String.valueOf(err));
                }
                View decor = activity.getWindow().getDecorView();
                decor.postDelayed(() -> {
                    if (!SystemUi.isFullscreen() && !activity.isFinishing() && !activity.isDestroyed()) {
                        SystemUi.applyNormal(activity);
                    }
                }, 450);
            } catch (Throwable err) {
                CrashLog.append(activity, "FULLSCREEN_EXIT_ERROR", String.valueOf(err));
            }
        });
        call.resolve();
    }

    @PluginMethod
    public void state(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("fullscreen", SystemUi.isFullscreen());
        call.resolve(ret);
    }
}