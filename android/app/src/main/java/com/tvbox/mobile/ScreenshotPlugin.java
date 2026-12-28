package com.tvbox.mobile;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.PixelCopy;
import android.view.View;
import android.view.Window;
import android.widget.Toast;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;

/**
 * 截屏插件：把播放器当前画面保存到系统相册。
 * - saveImage：前端 Canvas 抽帧成功后传入 base64（HLS/MSE 播放时可直接抽帧，不依赖系统录屏权限）
 * - captureScreen：前端抽帧被跨域限制拦下时，用 PixelCopy 抓取当前窗口画面兜底
 */
@CapacitorPlugin(name = "Screenshot")
public class ScreenshotPlugin extends Plugin {

    @PluginMethod
    public void saveImage(PluginCall call) {
        String base64 = call.getString("base64", "");
        if (base64 == null || base64.trim().isEmpty()) {
            call.reject("截图为空");
            return;
        }
        final String name = safeName(call.getString("filename", "feilin-" + System.currentTimeMillis() + ".jpg"));
        final String mime = name.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg";
        final Context ctx = getContext();
        new Thread(() -> {
            try {
                String raw = base64;
                int comma = raw.indexOf(',');
                if (raw.startsWith("data:") && comma > 0) raw = raw.substring(comma + 1);
                byte[] bytes = Base64.decode(raw, Base64.DEFAULT);
                saveBytes(ctx, bytes, name, mime, call);
            } catch (Throwable err) {
                call.reject("保存截图失败：" + err.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void captureScreen(PluginCall call) {
        final android.app.Activity activity = getActivity();
        if (activity == null || activity.getWindow() == null) {
            call.reject("无法获取当前画面");
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                Window window = activity.getWindow();
                View decor = window.getDecorView();
                int w = decor.getWidth();
                int h = decor.getHeight();
                if (w <= 0 || h <= 0) {
                    call.reject("画面尚未准备好");
                    return;
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    Bitmap bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
                    try {
                        PixelCopy.request(window, bitmap, result -> {
                            if (result == PixelCopy.SUCCESS) {
                                saveBitmapAsync(bitmap, call);
                            } else {
                                bitmap.recycle();
                                fallbackViewCapture(decor, call);
                            }
                        }, new Handler(Looper.getMainLooper()));
                    } catch (Throwable err) {
                        bitmap.recycle();
                        fallbackViewCapture(decor, call);
                    }
                } else {
                    fallbackViewCapture(decor, call);
                }
            } catch (Throwable err) {
                call.reject("截屏失败：" + err.getMessage());
            }
        });
    }

    private void fallbackViewCapture(View view, PluginCall call) {
        try {
            Bitmap bitmap = Bitmap.createBitmap(view.getWidth(), view.getHeight(), Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(bitmap);
            view.draw(canvas);
            saveBitmapAsync(bitmap, call);
        } catch (Throwable err) {
            call.reject("截屏失败：" + err.getMessage());
        }
    }

    private void saveBitmapAsync(Bitmap bitmap, PluginCall call) {
        final Context ctx = getContext();
        final String name = "feilin-" + System.currentTimeMillis() + ".jpg";
        new Thread(() -> {
            try {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                bitmap.compress(Bitmap.CompressFormat.JPEG, 92, out);
                bitmap.recycle();
                saveBytes(ctx, out.toByteArray(), name, "image/jpeg", call);
            } catch (Throwable err) {
                call.reject("保存截图失败：" + err.getMessage());
            }
        }).start();
    }

    private void saveBytes(Context ctx, byte[] bytes, String name, String mime, PluginCall call) {
        if (ctx == null) {
            call.reject("上下文不可用");
            return;
        }
        try {
            String savedUri = "";
            String savedPath = "";
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver resolver = ctx.getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.Images.Media.DISPLAY_NAME, name);
                values.put(MediaStore.Images.Media.MIME_TYPE, mime);
                values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/菲林放映室");
                values.put(MediaStore.Images.Media.IS_PENDING, 1);
                Uri uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                if (uri == null) throw new IllegalStateException("无法创建相册文件");
                try (java.io.OutputStream os = resolver.openOutputStream(uri)) {
                    if (os == null) throw new IllegalStateException("无法写入相册文件");
                    os.write(bytes);
                }
                values.clear();
                values.put(MediaStore.Images.Media.IS_PENDING, 0);
                resolver.update(uri, values, null, null);
                savedUri = uri.toString();
                savedPath = Environment.DIRECTORY_PICTURES + "/菲林放映室/" + name;
            } else {
                File dir = new File(ctx.getExternalFilesDir(Environment.DIRECTORY_PICTURES), "菲林放映室");
                if (!dir.exists()) dir.mkdirs();
                File file = new File(dir, name);
                try (FileOutputStream fos = new FileOutputStream(file)) {
                    fos.write(bytes);
                }
                savedPath = file.getAbsolutePath();
                savedUri = Uri.fromFile(file).toString();
                try {
                    android.media.MediaScannerConnection.scanFile(ctx, new String[]{file.getAbsolutePath()}, new String[]{mime}, null);
                } catch (Throwable ignored) {
                    /* ignore */
                }
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("uri", savedUri);
            ret.put("path", savedPath);
            ret.put("name", name);
            call.resolve(ret);
        } catch (Throwable err) {
            call.reject("保存截图失败：" + err.getMessage());
        }
    }

    private static String safeName(String input) {
        String s = input == null ? "" : input.replaceAll("[\\\\/:*?\"<>|]", "_").trim();
        if (s.isEmpty()) s = "feilin-" + System.currentTimeMillis() + ".jpg";
        if (!s.endsWith(".jpg") && !s.endsWith(".jpeg") && !s.endsWith(".png")) s = s + ".jpg";
        return s;
    }
}