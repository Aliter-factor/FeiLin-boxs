package com.tvbox.mobile;

import android.app.ActivityManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.webkit.WebSettings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 设备性能分级：低配 / 中配 / 高配。
 * 前端和同包 Web 服务根据分级决定同时加载多少片源、是否播放 Canvas 动画、是否关闭毛玻璃等。
 * 同时向上层提供最近一次崩溃日志，便于定位部分机型闪退。
 */
@CapacitorPlugin(name = "DeviceProfile")
public class DeviceProfilePlugin extends Plugin {

    private static final Pattern CHROME_RE = Pattern.compile("Chrome/(\\d+)");

    @PluginMethod
    public void getProfile(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            call.reject("无法读取设备信息");
            return;
        }
        ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
        ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
        if (am != null) {
            try {
                am.getMemoryInfo(mi);
            } catch (Throwable ignored) {
                /* ignore */
            }
        }
        long totalMb = mi.totalMem / (1024L * 1024L);
        boolean lowRam = Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT && am != null && am.isLowRamDevice();
        int cores = Math.max(1, Runtime.getRuntime().availableProcessors());
        int sdk = Build.VERSION.SDK_INT;
        int webMajor = webViewMajor(ctx);
        SharedPreferences sp = ctx.getSharedPreferences("feilin_native", Context.MODE_PRIVATE);
        boolean safeMode = sp.getBoolean("safe_mode", false);

        String tier;
        if (safeMode || lowRam || (totalMb > 0 && totalMb <= 6144) || cores <= 6 || sdk <= 29 || (webMajor > 0 && webMajor < 80)) {
            tier = "low";
        } else if ((totalMb > 0 && totalMb <= 8192) || cores <= 8 || sdk <= 30 || (webMajor > 0 && webMajor < 104)) {
            tier = "mid";
        } else {
            tier = "high";
        }

        JSObject ret = new JSObject();
        ret.put("tier", tier);
        ret.put("totalMemoryMb", totalMb);
        ret.put("memoryClassMb", am != null ? am.getMemoryClass() : 0);
        ret.put("isLowRamDevice", lowRam);
        ret.put("cores", cores);
        ret.put("sdkInt", sdk);
        ret.put("webViewMajor", webMajor);
        ret.put("safeMode", safeMode);
        ret.put("model", Build.MANUFACTURER + " " + Build.MODEL);
        call.resolve(ret);
    }

    @PluginMethod
    public void readCrashLog(PluginCall call) {
        JSObject ret = new JSObject();
        Context ctx = getContext();
        ret.put("log", ctx != null ? CrashLog.read(ctx) : "");
        ret.put("device", CrashLog.deviceLine());
        call.resolve(ret);
    }

    @PluginMethod
    public void clearCrashLog(PluginCall call) {
        Context ctx = getContext();
        if (ctx != null) CrashLog.clear(ctx);
        call.resolve();
    }

    @PluginMethod
    public void logJsError(PluginCall call) {
        Context ctx = getContext();
        String message = call.getString("message", "");
        String source = call.getString("source", "");
        String stack = call.getString("stack", "");
        if (ctx != null) {
            CrashLog.append(ctx, "JS_ERROR", "来源：" + source + "\n" + message + "\n" + stack);
        }
        call.resolve();
    }

    private static int webViewMajor(Context ctx) {
        try {
            String ua = WebSettings.getDefaultUserAgent(ctx);
            if (ua == null) return 0;
            Matcher m = CHROME_RE.matcher(ua);
            if (m.find()) return Integer.parseInt(m.group(1));
        } catch (Throwable ignored) {
            /* ignore */
        }
        return 0;
    }
}