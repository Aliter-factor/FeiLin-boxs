package com.tvbox.mobile;

import android.content.Context;
import android.content.SharedPreferences;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 网络双栈（IPv4 / IPv6）适配：
 * 部分运营商 / 路由器 IPv6 路由不通时，Android 默认网络栈会先在 AAAA 地址上卡很久才回退 IPv4，
 * 表现为「网页能开但采集源特别慢」。这里在后台实测 IPv4 / IPv6 出口连通性与延迟：
 * - 记录到 SharedPreferences，下次启动时在 WebView / 网络库初始化前设置 java.net.preferIPv4Stack
 * - 前端和后端诊断页可读取当前双栈探测结果
 */
@CapacitorPlugin(name = "Network")
public class NetworkPlugin extends Plugin {

    private static final String PREFS = "feilin_native";
    private static final String KEY_PREFER_IPV4 = "prefer_ipv4";
    private static final String KEY_V4_OK = "net_v4_ok";
    private static final String KEY_V6_OK = "net_v6_ok";
    private static final String KEY_V4_MS = "net_v4_ms";
    private static final String KEY_V6_MS = "net_v6_ms";

    /** 必须在任何网络类初始化前调用：MainActivity.onCreate 最前面 */
    public static void applyStoredPreference(Context ctx) {
        try {
            SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            boolean preferV4 = sp.getBoolean(KEY_PREFER_IPV4, false);
            if (preferV4) {
                System.setProperty("java.net.preferIPv4Stack", "true");
            }
        } catch (Throwable ignored) {
            /* ignore */
        }
    }

    /** 后台探测一次并写入偏好，供下次启动生效 */
    public static void refreshPreferenceAsync(Context ctx) {
        if (ctx == null) return;
        final Context app = ctx.getApplicationContext();
        new Thread(() -> {
            try {
                ProbeResult r = probe();
                SharedPreferences sp = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
                // 只有 IPv4 通、IPv6 不通（或 IPv6 明显更慢）时才强制 IPv4；纯 IPv6 环境保持默认双栈
                boolean preferV4 = r.v4Ok && (!r.v6Ok || (r.v4Ms > 0 && r.v6Ms > 0 && r.v4Ms + 350 < r.v6Ms));
                sp.edit()
                    .putBoolean(KEY_PREFER_IPV4, preferV4)
                    .putBoolean(KEY_V4_OK, r.v4Ok)
                    .putBoolean(KEY_V6_OK, r.v6Ok)
                    .putLong(KEY_V4_MS, r.v4Ms)
                    .putLong(KEY_V6_MS, r.v6Ms)
                    .apply();
            } catch (Throwable ignored) {
                /* ignore */
            }
        }, "feilin-net-probe").start();
    }

    @PluginMethod
    public void getInfo(PluginCall call) {
        new Thread(() -> {
            try {
                ProbeResult r = probe();
                JSObject ret = buildResult(getContext(), r);
                call.resolve(ret);
            } catch (Throwable err) {
                call.reject("网络探测失败：" + err.getMessage());
            }
        }, "feilin-net-info").start();
    }

    @PluginMethod
    public void setPreferIpv4(PluginCall call) {
        Context ctx = getContext();
        Boolean prefer = call.getBoolean("preferIpv4");
        if (ctx != null && prefer != null) {
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(KEY_PREFER_IPV4, prefer).apply();
            try {
                System.setProperty("java.net.preferIPv4Stack", prefer ? "true" : "false");
            } catch (Throwable ignored) {
                /* ignore */
            }
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("preferIpv4", prefer != null && prefer);
        ret.put("restartNeeded", true);
        call.resolve(ret);
    }

    private static JSObject buildResult(Context ctx, ProbeResult r) {
        JSObject ret = new JSObject();
        ret.put("ipv4", r.v4Ok);
        ret.put("ipv6", r.v6Ok);
        ret.put("ipv4Ms", r.v4Ms);
        ret.put("ipv6Ms", r.v6Ms);
        ret.put("preferIpv4", r.preferV4);
        ret.put("family", r.v4Ok && r.v6Ok ? "dual" : r.v6Ok ? "ipv6" : r.v4Ok ? "ipv4" : "unknown");
        ret.put("dnsIpv4", r.dnsV4);
        ret.put("dnsIpv6", r.dnsV6);
        boolean stored = false;
        if (ctx != null) {
            SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            stored = sp.getBoolean(KEY_PREFER_IPV4, false);
        }
        ret.put("storedPreferIpv4", stored);
        return ret;
    }

    private static final class ProbeResult {
        boolean v4Ok;
        boolean v6Ok;
        long v4Ms;
        long v6Ms;
        boolean preferV4;
        int dnsV4;
        int dnsV6;
    }

    private static ProbeResult probe() {
        ProbeResult r = new ProbeResult();
        // 并行测 IPv4 / IPv6，单次连接最长 1.2 秒，不拖慢启动
        final long[] v4ms = new long[]{-1};
        final long[] v6ms = new long[]{-1};
        Thread t4 = new Thread(() -> v4ms[0] = tcpProbe("223.5.5.5", 443, 1200), "net-v4");
        Thread t6 = new Thread(() -> v6ms[0] = tcpProbe("2400:3200::1", 443, 1200), "net-v6");
        t4.start();
        t6.start();
        try {
            t4.join(1600);
            t6.join(1600);
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        }
        r.v4Ok = v4ms[0] >= 0;
        r.v6Ok = v6ms[0] >= 0;
        r.v4Ms = Math.max(-1, v4ms[0]);
        r.v6Ms = Math.max(-1, v6ms[0]);
        r.preferV4 = r.v4Ok && (!r.v6Ok || (r.v4Ms > 0 && r.v6Ms > 0 && r.v4Ms + 350 < r.v6Ms));
        try {
            InetAddress[] list = InetAddress.getAllByName("www.baidu.com");
            for (InetAddress a : list) {
                if (a instanceof Inet4Address) r.dnsV4++;
                else if (a instanceof Inet6Address) r.dnsV6++;
            }
        } catch (Throwable ignored) {
            /* ignore */
        }
        return r;
    }

    private static long tcpProbe(String host, int port, int timeoutMs) {
        long started = System.currentTimeMillis();
        Socket socket = new Socket();
        try {
            InetAddress addr = InetAddress.getByName(host);
            socket.connect(new InetSocketAddress(addr, port), timeoutMs);
            return Math.max(1, System.currentTimeMillis() - started);
        } catch (Throwable err) {
            return -1;
        } finally {
            try {
                socket.close();
            } catch (Throwable ignored) {
                /* ignore */
            }
        }
    }
}