package com.tvbox.mobile;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.os.Build;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

/**
 * 全 App 的系统栏统一控制。
 *
 * - 普通内容页（normal）：状态栏保留（底色和界面底色一致），底部导航栏隐藏，
 *   内容一直铺到屏幕最底边；从屏幕底部上滑可以临时唤出导航栏。
 * - 横屏全屏（fullscreen，播放器/直播全屏）：铺满整块屏幕（含刘海区），
 *   状态栏和导航栏都隐藏，从边缘上滑临时唤出，松开后自动收回。
 */
final class SystemUi {
    /** 界面底色，和前端 --bg (#120f17) 保持一致 */
    private static final int APP_BG = Color.parseColor("#120F17");

    private static boolean fullscreen;

    private SystemUi() {}

    static boolean isFullscreen() {
        return fullscreen;
    }

    /** 按当前模式（普通内容页 / 横屏全屏）重新贴合系统栏 */
    static void reapply(Activity activity) {
        if (activity == null) return;
        try {
            if (fullscreen) applyFullscreen(activity);
            else applyNormal(activity);
        } catch (Throwable err) {
            CrashLog.append(activity, "SYSTEM_UI_REAPPLY_ERROR", String.valueOf(err));
        }
    }

    /** 普通内容页：隐藏底部导航栏，状态栏保留 */
    static void applyNormal(Activity activity) {
        if (activity == null) return;
        try {
            fullscreen = false;
            Window window = activity.getWindow();
            View decor = window.getDecorView();

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                WindowManager.LayoutParams attrs = window.getAttributes();
                attrs.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT;
                window.setAttributes(attrs);
            }
            WindowCompat.setDecorFitsSystemWindows(window, true);
            window.setBackgroundDrawable(new ColorDrawable(APP_BG));
            window.setStatusBarColor(APP_BG);
            window.setNavigationBarColor(Color.BLACK);

            WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(window, decor);
            bars.setAppearanceLightStatusBars(false);
            bars.setAppearanceLightNavigationBars(false);
            bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            bars.show(WindowInsetsCompat.Type.statusBars());
            bars.hide(WindowInsetsCompat.Type.navigationBars());
        } catch (Throwable err) {
            CrashLog.append(activity, "SYSTEM_UI_NORMAL_ERROR", String.valueOf(err));
        }
    }

    /** 横屏全屏：铺满整块屏幕，状态栏 + 导航栏一起隐藏 */
    static void applyFullscreen(Activity activity) {
        if (activity == null) return;
        try {
            fullscreen = true;
            Window window = activity.getWindow();
            View decor = window.getDecorView();

            WindowCompat.setDecorFitsSystemWindows(window, false);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                WindowManager.LayoutParams attrs = window.getAttributes();
                attrs.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
                window.setAttributes(attrs);
            }
            window.setBackgroundDrawable(new ColorDrawable(Color.BLACK));
            window.setStatusBarColor(Color.TRANSPARENT);
            window.setNavigationBarColor(Color.TRANSPARENT);

            WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(window, decor);
            bars.setAppearanceLightStatusBars(false);
            bars.setAppearanceLightNavigationBars(false);
            bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            bars.hide(WindowInsetsCompat.Type.systemBars());
        } catch (Throwable err) {
            CrashLog.append(activity, "SYSTEM_UI_FULLSCREEN_ERROR", String.valueOf(err));
        }
    }
}