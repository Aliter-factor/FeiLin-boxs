package com.tvbox.mobile;

import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.BridgeWebViewClient;

public class MainActivity extends BridgeActivity {
    /** 防止 insets 连续变化时重复排队 */
    private boolean reapplyScheduled = false;
    /** 透明默认视频封面：覆盖安卓 WebView 自带的灰色大播放键 */
    private Bitmap transparentVideoPoster;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // 先把原生 Java 崩溃写入应用私有日志（放在最前面，启动阶段异常也能记下）
        CrashLog.install(getApplicationContext());
        // IPv4/IPv6 双栈：上次探测到 IPv6 不通时，在任何网络库初始化前优先 IPv4，避免 AAAA 连接卡住
        NetworkPlugin.applyStoredPreference(getApplicationContext());
        // 设备性能分级 / 诊断日志（低配机降载、部分机型闪退排查）
        registerPlugin(DeviceProfilePlugin.class);
        // 播放器全屏用的原生插件（锁横屏 + 隐藏状态栏/导航栏）
        registerPlugin(FullscreenPlugin.class);
        // 应用内下载并拉起安装 APK 的插件
        registerPlugin(UpdateInstallerPlugin.class);
        // DLNA 投屏插件（SSDP 搜索电视 + AVTransport SOAP）
        registerPlugin(CastPlugin.class);
        // 截屏保存到相册（Canvas 抽帧保存 + PixelCopy 窗口截图兜底）
        registerPlugin(ScreenshotPlugin.class);
        // IPv4 / IPv6 双栈探测与网络诊断
        registerPlugin(NetworkPlugin.class);
        super.onCreate(savedInstanceState);

        // 内容页全屏：隐藏底部导航栏，内容一直铺到屏幕最底边
        SystemUi.applyNormal(this);
        // 后台刷新 IPv4/IPv6 探测结果，供下次启动自动选择协议栈
        NetworkPlugin.refreshPreferenceAsync(getApplicationContext());

        // 键盘弹出/收起、系统栏显隐都会让 insets 变化，变了就重新贴合一次
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView != null) {
            // 替换默认 WebViewClient：处理渲染进程被系统回收/崩溃，避免整个 App 直接闪退
            bridge.setWebViewClient(createSafeWebViewClient());
            // 替换 WebChromeClient：保留 Capacitor 的全部网页能力，仅把 WebView
            // 默认的视频封面（灰色大播放按钮）换成透明图，直播和播放器都不再出现
            transparentVideoPoster = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888);
            webView.setWebChromeClient(new BridgeWebChromeClient(bridge) {
                @Override
                public Bitmap getDefaultVideoPoster() {
                    return transparentVideoPoster;
                }
            });
            webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
            webView.setOnApplyWindowInsetsListener((v, insets) -> {
                scheduleReapply();
                return insets;
            });
        }
    }

    private BridgeWebViewClient createSafeWebViewClient() {
        return new BridgeWebViewClient(bridge) {
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                boolean didCrash = detail != null && detail.didCrash();
                CrashLog.append(getApplicationContext(), "WEBVIEW_RENDERER_GONE",
                    "didCrash=" + didCrash + "\n" + CrashLog.deviceLine());
                SharedPreferences sp = getSharedPreferences("feilin_native", MODE_PRIVATE);
                long now = System.currentTimeMillis();
                long last = sp.getLong("render_gone_at", 0L);
                int count = now - last < 60_000L ? sp.getInt("render_gone_count", 0) + 1 : 1;
                // 1 分钟内连续两次渲染进程崩溃：下次启动强制低配安全模式，减少特效和并发
                boolean safe = sp.getBoolean("safe_mode", false) || count >= 2;
                sp.edit()
                    .putLong("render_gone_at", now)
                    .putInt("render_gone_count", count)
                    .putBoolean("safe_mode", safe)
                    .apply();

                // 返回 true 表示应用已自行兜底，不交给系统杀进程
                try {
                    if (view != null && view.getParent() instanceof ViewGroup) {
                        ((ViewGroup) view.getParent()).removeView(view);
                    }
                } catch (Throwable ignored) {
                    /* ignore */
                }
                try {
                    if (!isFinishing() && !isDestroyed()) {
                        Intent intent = new Intent(MainActivity.this, MainActivity.class);
                        intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TASK | Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(intent);
                        finish();
                    }
                } catch (Throwable err) {
                    CrashLog.append(getApplicationContext(), "RENDER_RECOVER_FAILED", String.valueOf(err));
                }
                return true;
            }
        };
    }

    private void scheduleReapply() {
        if (reapplyScheduled) return;
        reapplyScheduled = true;
        getWindow().getDecorView().postDelayed(() -> {
            reapplyScheduled = false;
            if (!isFinishing() && !isDestroyed()) SystemUi.reapply(this);
        }, 60);
    }

    @Override
    public void onResume() {
        super.onResume();
        if (!isFinishing() && !isDestroyed()) SystemUi.reapply(this);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && !isFinishing() && !isDestroyed()) SystemUi.reapply(this);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        getWindow().getDecorView().postDelayed(() -> {
            if (!isFinishing() && !isDestroyed()) SystemUi.reapply(this);
        }, 200);
    }

    /**
     * 系统返回键：先交给网页判断（退全屏 → 路由回上一页），
     * 网页返回 exit 时才真正退出 App，避免一按返回就杀进程。
     */
    @Override
    public void onBackPressed() {
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView == null) {
            finish();
            return;
        }
        try {
            webView.evaluateJavascript(
                "(function(){try{return (window.__TVBOX_BACK__ && window.__TVBOX_BACK__()) || 'exit'}catch(e){return 'exit'}})()",
                value -> {
                    String result = value == null ? "" : value.replace("\"", "");
                    if (!"handled".equals(result)) {
                        MainActivity.this.finish();
                    }
                }
            );
        } catch (Throwable err) {
            CrashLog.append(getApplicationContext(), "BACK_HANDLER_ERROR", String.valueOf(err));
            finish();
        }
    }

    @Override
    public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        try {
            if (level >= android.content.ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW && bridge != null) {
                WebView wv = bridge.getWebView();
                if (wv != null) {
                    wv.evaluateJavascript("try{window.dispatchEvent(new Event('feilin:trim'))}catch(e){}", null);
                }
            }
        } catch (Throwable ignored) {
            /* ignore */
        }
    }
}