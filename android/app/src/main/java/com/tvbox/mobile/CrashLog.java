package com.tvbox.mobile;

import android.content.Context;
import android.os.Build;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * 轻量本地异常记录：把 Java 未捕获异常、WebView 渲染进程崩溃、JS 报错写到应用私有目录。
 * 目的：部分机型闪退后，用户不用连电脑也能在「设置 → 关于与角色 → 运行诊断」里看到原因。
 */
final class CrashLog {

    private static final String FILE_NAME = "last-crash.txt";
    private static final int MAX_BYTES = 96 * 1024;
    private static final int MAX_ENTRY_CHARS = 6000;

    private CrashLog() {}

    static void install(Context context) {
        final Context app = context.getApplicationContext();
        final Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, throwable) -> {
            try {
                StringWriter writer = new StringWriter();
                writer.append("Java 未捕获异常 · 线程 ").append(thread.getName()).append('\n');
                writer.append(deviceLine());
                writer.append('\n');
                writer.append(stackOf(throwable));
                append(app, "JAVA_CRASH", writer.toString());
            } catch (Throwable ignored) {
                /* 崩溃记录本身不能再次抛异常 */
            }
            if (previous != null) {
                previous.uncaughtException(thread, throwable);
            } else {
                android.os.Process.killProcess(android.os.Process.myPid());
                System.exit(10);
            }
        });
    }

    static synchronized void append(Context context, String kind, String body) {
        try {
            File file = new File(context.getApplicationContext().getFilesDir(), FILE_NAME);
            String text = body == null ? "" : body;
            if (text.length() > MAX_ENTRY_CHARS) text = text.substring(0, MAX_ENTRY_CHARS) + "\n…（已截断）";
            String stamp = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.CHINA).format(new Date());
            String entry = "[" + stamp + "] " + kind + "\n" + text.trim() + "\n\n";

            byte[] old = readBytes(file);
            byte[] add = entry.getBytes(StandardCharsets.UTF_8);
            byte[] merged = new byte[old.length + add.length];
            System.arraycopy(old, 0, merged, 0, old.length);
            System.arraycopy(add, 0, merged, old.length, add.length);
            if (merged.length > MAX_BYTES) {
                int keep = Math.min(merged.length, MAX_BYTES / 2);
                byte[] tail = new byte[keep];
                System.arraycopy(merged, merged.length - keep, tail, 0, keep);
                merged = tail;
            }
            try (FileOutputStream out = new FileOutputStream(file, false)) {
                out.write(merged);
            }
        } catch (Throwable ignored) {
            /* ignore */
        }
    }

    static synchronized String read(Context context) {
        try {
            File file = new File(context.getApplicationContext().getFilesDir(), FILE_NAME);
            if (!file.exists()) return "";
            byte[] data = readBytes(file);
            return new String(data, StandardCharsets.UTF_8);
        } catch (Throwable ignored) {
            return "";
        }
    }

    static synchronized void clear(Context context) {
        try {
            File file = new File(context.getApplicationContext().getFilesDir(), FILE_NAME);
            if (file.exists()) //noinspection ResultOfMethodCallIgnored
                file.delete();
        } catch (Throwable ignored) {
            /* ignore */
        }
    }

    static String deviceLine() {
        return Build.MANUFACTURER + " " + Build.MODEL + " · Android " + Build.VERSION.RELEASE
            + " (API " + Build.VERSION.SDK_INT + ")";
    }

    private static byte[] readBytes(File file) {
        if (file == null || !file.exists()) return new byte[0];
        try (FileInputStream in = new FileInputStream(file);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toByteArray();
        } catch (Throwable ignored) {
            return new byte[0];
        }
    }

    private static String stackOf(Throwable throwable) {
        if (throwable == null) return "unknown";
        java.io.StringWriter sw = new java.io.StringWriter();
        java.io.PrintWriter pw = new java.io.PrintWriter(sw);
        throwable.printStackTrace(pw);
        pw.flush();
        return sw.toString();
    }

    /** 避免额外依赖 java.io.StringWriter 的 import 在旧 API 上被裁剪 */
    private static final class StringWriter extends java.io.StringWriter {}
}