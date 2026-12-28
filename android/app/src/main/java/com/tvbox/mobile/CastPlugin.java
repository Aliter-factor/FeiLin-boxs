package com.tvbox.mobile;

import android.content.Context;
import android.net.wifi.WifiManager;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * DLNA 投屏（UPnP MediaRenderer）：
 *   discover()：SSDP M-SEARCH 找同一局域网的 MediaRenderer，解析设备描述里的 AVTransport controlURL；
 *   play()    ：SOAP SetAVTransportURI + Play，把播放地址交给电视；
 *   stop()    ：SOAP Stop。
 *
 * 只依赖系统 UDP / HTTP 能力，不引入第三方库；所有网络操作都在后台线程，结果回到 Capacitor 线程 resolve。
 */
@CapacitorPlugin(name = "Cast")
public class CastPlugin extends Plugin {

    private static final String SSDP_ADDR = "239.255.255.250";
    private static final int SSDP_PORT = 1900;
    private static final String AVT = "urn:schemas-upnp-org:service:AVTransport:1";

    private static final Pattern SERVICE_RE = Pattern.compile("<service[^>]*>(.*?)</service>", Pattern.DOTALL | Pattern.CASE_INSENSITIVE);

    // ---------------- discover ----------------

    @PluginMethod
    public void discover(PluginCall call) {
        final int timeout = Math.max(1000, Math.min(8000, call.getInt("timeout", 3500)));
        final Context ctx = getContext().getApplicationContext();
        new Thread(() -> {
            JSObject ret = new JSObject();
            try {
                List<String> locations = ssdpSearch(timeout);
                List<JSObject> devices = describeAll(locations, 3600);
                JSArray arr = new JSArray();
                for (JSObject d : devices) arr.put(d);
                ret.put("ok", true);
                ret.put("devices", arr);
            } catch (Throwable t) {
                ret.put("ok", false);
                ret.put("devices", new JSArray());
                ret.put("error", t.getMessage() != null ? t.getMessage() : "搜索投屏设备失败");
            }
            call.resolve(ret);
        }, "feilin-cast-discover").start();
    }

    /** 发送两轮 SSDP M-SEARCH，收集响应里的 LOCATION */
    private List<String> ssdpSearch(int timeoutMs) {
        List<String> locations = new ArrayList<>();
        WifiManager.MulticastLock lock = null;
        DatagramSocket socket = null;
        try {
            try {
                WifiManager wm = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    lock = wm.createMulticastLock("feilin-cast");
                    lock.setReferenceCounted(false);
                    lock.acquire();
                }
            } catch (Throwable ignore) {
                // 没有 MULTICAST_STATE 权限也不影响单播响应
            }
            socket = new DatagramSocket();
            socket.setSoTimeout(350);
            socket.setBroadcast(true);

            String[] targets = {
                "urn:schemas-upnp-org:device:MediaRenderer:1",
                "urn:schemas-upnp-org:device:AVTransport:1",
                "ssdp:all"
            };
            InetAddress group = InetAddress.getByName(SSDP_ADDR);
            long sentAt = System.currentTimeMillis();
            for (String st : targets) {
                String msg = "M-SEARCH * HTTP/1.1\r\n"
                    + "HOST: " + SSDP_ADDR + ":" + SSDP_PORT + "\r\n"
                    + "MAN: \"ssdp:discover\"\r\n"
                    + "MX: 2\r\n"
                    + "ST: " + st + "\r\n\r\n";
                byte[] data = msg.getBytes(StandardCharsets.UTF_8);
                try {
                    socket.send(new DatagramPacket(data, data.length, group, SSDP_PORT));
                } catch (Throwable ignore) {
                }
            }
            long deadline = sentAt + timeoutMs;
            byte[] buf = new byte[4096];
            boolean resent = false;
            while (System.currentTimeMillis() < deadline) {
                // 过半还没收到任何响应时补发一轮 MediaRenderer 搜索
                if (!resent && locations.isEmpty() && System.currentTimeMillis() - sentAt > timeoutMs / 2) {
                    resent = true;
                    String msg = "M-SEARCH * HTTP/1.1\r\n"
                        + "HOST: " + SSDP_ADDR + ":" + SSDP_PORT + "\r\n"
                        + "MAN: \"ssdp:discover\"\r\n"
                        + "MX: 1\r\n"
                        + "ST: urn:schemas-upnp-org:device:MediaRenderer:1\r\n\r\n";
                    byte[] data = msg.getBytes(StandardCharsets.UTF_8);
                    try {
                        socket.send(new DatagramPacket(data, data.length, group, SSDP_PORT));
                    } catch (Throwable ignore) {
                    }
                }
                try {
                    DatagramPacket resp = new DatagramPacket(buf, buf.length);
                    socket.receive(resp);
                    String text = new String(resp.getData(), 0, resp.getLength(), StandardCharsets.UTF_8);
                    String loc = header(text, "LOCATION");
                    if (loc != null && !loc.isEmpty() && !locations.contains(loc) && locations.size() < 24) {
                        locations.add(loc);
                    }
                } catch (SocketTimeoutException te) {
                    // 正常的读超时，继续等到达 deadline
                } catch (Throwable e) {
                    break;
                }
            }
        } catch (Throwable ignore) {
        } finally {
            if (socket != null) socket.close();
            if (lock != null) {
                try {
                    lock.release();
                } catch (Throwable ignore) {
                }
            }
        }
        return locations;
    }

    /** 并发拉取每个 LOCATION 的设备描述，只保留带 AVTransport 服务的 MediaRenderer */
    private List<JSObject> describeAll(List<String> locations, int totalTimeoutMs) {
        List<JSObject> out = new ArrayList<>();
        if (locations.isEmpty()) return out;
        ExecutorService pool = Executors.newFixedThreadPool(6);
        try {
            List<Future<JSObject>> futures = new ArrayList<>();
            for (final String loc : locations) {
                futures.add(pool.submit(() -> describeDevice(loc)));
            }
            long deadline = System.currentTimeMillis() + totalTimeoutMs;
            LinkedHashMap<String, JSObject> uniq = new LinkedHashMap<>();
            for (Future<JSObject> f : futures) {
                try {
                    long left = Math.max(80, deadline - System.currentTimeMillis());
                    JSObject dev = f.get(left, TimeUnit.MILLISECONDS);
                    if (dev == null) continue;
                    String key = dev.getString("id", null);
                    if (key == null || key.isEmpty()) key = dev.getString("controlUrl", "");
                    if (!uniq.containsKey(key)) {
                        uniq.put(key, dev);
                        out.add(dev);
                    }
                } catch (Throwable ignore) {
                }
            }
        } finally {
            pool.shutdownNow();
        }
        return out;
    }

    private JSObject describeDevice(String location) {
        try {
            String xml = httpGet(location, 2600);
            if (xml == null || xml.isEmpty()) return null;
            String friendly = textTag(xml, "friendlyName");
            String model = textTag(xml, "modelName");
            String udn = textTag(xml, "UDN");
            String controlURL = null;
            String serviceType = null;
            Matcher m = SERVICE_RE.matcher(xml);
            while (m.find()) {
                String block = m.group(1);
                String type = textTag(block, "serviceType");
                String ctrl = textTag(block, "controlURL");
                if (type != null && type.contains("AVTransport") && ctrl != null && !ctrl.trim().isEmpty()) {
                    controlURL = ctrl.trim();
                    serviceType = type.trim();
                    break;
                }
            }
            if (controlURL == null) return null;
            String resolved = resolveUrl(location, controlURL);
            URL loc = new URL(location);
            JSObject o = new JSObject();
            o.put("id", udn != null && !udn.isEmpty() ? udn.trim() : resolved);
            String name = friendly != null && !friendly.isEmpty() ? friendly : (model != null && !model.isEmpty() ? model : loc.getHost());
            o.put("name", decodeXml(name.trim()));
            o.put("model", decodeXml(model != null && !model.trim().isEmpty() ? model.trim() : "DLNA MediaRenderer"));
            o.put("host", loc.getHost());
            o.put("location", location);
            o.put("controlUrl", resolved);
            o.put("serviceType", serviceType);
            return o;
        } catch (Throwable t) {
            return null;
        }
    }

    // ---------------- play / stop ----------------

    @PluginMethod
    public void play(PluginCall call) {
        final String controlUrl = call.getString("controlUrl");
        final String url = call.getString("url");
        final String title = call.getString("title", "菲林放映室");
        final String serviceType = call.getString("serviceType");
        if (controlUrl == null || controlUrl.isEmpty() || url == null || url.isEmpty()) {
            call.reject("缺少投屏地址");
            return;
        }
        new Thread(() -> {
            try {
                String meta = buildDidl(title == null ? "菲林放映室" : title, url);
                String sType = serviceType != null && !serviceType.isEmpty() ? serviceType : AVT;
                String err = soap(controlUrl, sType, "SetAVTransportURI",
                    "<InstanceID>0</InstanceID>"
                        + "<CurrentURI>" + xmlEscape(url) + "</CurrentURI>"
                        + "<CurrentURIMetaData>" + xmlEscape(meta) + "</CurrentURIMetaData>");
                if (err == null) {
                    err = soap(controlUrl, sType, "Play", "<InstanceID>0</InstanceID><Speed>1</Speed>");
                }
                JSObject ret = new JSObject();
                if (err != null) {
                    ret.put("ok", false);
                    ret.put("error", err);
                } else {
                    ret.put("ok", true);
                }
                call.resolve(ret);
            } catch (Throwable t) {
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("error", t.getMessage() != null ? t.getMessage() : "投屏失败");
                call.resolve(ret);
            }
        }, "feilin-cast-play").start();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        final String controlUrl = call.getString("controlUrl");
        final String serviceType = call.getString("serviceType");
        if (controlUrl == null || controlUrl.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
            return;
        }
        new Thread(() -> {
            String sType = serviceType != null && !serviceType.isEmpty() ? serviceType : AVT;
            String err = soap(controlUrl, sType, "Stop", "<InstanceID>0</InstanceID>");
            JSObject ret = new JSObject();
            ret.put("ok", err == null);
            if (err != null) ret.put("error", err);
            call.resolve(ret);
        }, "feilin-cast-stop").start();
    }

    private static String buildDidl(String title, String url) {
        return "<DIDL-Lite xmlns=\"urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/\" "
            + "xmlns:dc=\"http://purl.org/dc/elements/1.1/\" "
            + "xmlns:upnp=\"urn:schemas-upnp-org:metadata-1-0/upnp/\">"
            + "<item id=\"1\" parentID=\"0\" restricted=\"1\">"
            + "<dc:title>" + xmlEscape(title) + "</dc:title>"
            + "<upnp:class>object.item.videoItem</upnp:class>"
            + "<res protocolInfo=\"http-get:*:video/*:*\">" + xmlEscape(url) + "</res>"
            + "</item></DIDL-Lite>";
    }

    /** 返回 null 表示成功，否则返回错误描述 */
    private static String soap(String controlUrl, String serviceType, String action, String args) {
        HttpURLConnection conn = null;
        try {
            URL u = new URL(controlUrl);
            conn = (HttpURLConnection) u.openConnection();
            conn.setConnectTimeout(6000);
            conn.setReadTimeout(6000);
            conn.setRequestMethod("POST");
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "text/xml; charset=\"utf-8\"");
            conn.setRequestProperty("SOAPACTION", "\"" + serviceType + "#" + action + "\"");
            String body = "<?xml version=\"1.0\" encoding=\"utf-8\"?>"
                + "<s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" "
                + "s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\">"
                + "<s:Body><u:" + action + " xmlns:u=\"" + serviceType + "\">" + args + "</u:" + action + "></s:Body>"
                + "</s:Envelope>";
            byte[] data = body.getBytes(StandardCharsets.UTF_8);
            OutputStream os = conn.getOutputStream();
            os.write(data);
            os.flush();
            os.close();
            int code = conn.getResponseCode();
            if (code >= 200 && code < 300) return null;
            String detail = "";
            try {
                InputStream es = conn.getErrorStream();
                if (es != null) {
                    String errXml = readAll(es);
                    String desc = textTag(errXml, "errorDescription");
                    String c = textTag(errXml, "errorCode");
                    if (desc != null) detail = (c != null ? c + " " : "") + desc;
                }
            } catch (Throwable ignore) {
            }
            return "电视返回 " + code + (detail.isEmpty() ? "" : "（" + detail + "）");
        } catch (Throwable t) {
            String msg = t.getMessage();
            return msg != null && !msg.isEmpty() ? msg : "无法连接电视";
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    // ---------------- helpers ----------------

    private static String httpGet(String urlStr, int timeoutMs) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlStr);
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(timeoutMs);
            conn.setRequestMethod("GET");
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) return null;
            InputStream in = conn.getInputStream();
            String text = readAll(in);
            in.close();
            return text;
        } catch (Throwable t) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static String readAll(InputStream in) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] b = new byte[8192];
        int n;
        while ((n = in.read(b)) > 0) {
            out.write(b, 0, n);
            if (out.size() > 262144) break;
        }
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }

    private static String header(String text, String name) {
        String[] lines = text.split("\r?\n");
        for (String line : lines) {
            int idx = line.indexOf(':');
            if (idx <= 0) continue;
            if (line.substring(0, idx).trim().equalsIgnoreCase(name)) {
                return line.substring(idx + 1).trim();
            }
        }
        return null;
    }

    private static String textTag(String xml, String tag) {
        try {
            Pattern p = Pattern.compile("<" + Pattern.quote(tag) + "(?:\\s[^>]*)?>(.*?)</" + Pattern.quote(tag) + ">", Pattern.DOTALL | Pattern.CASE_INSENSITIVE);
            Matcher m = p.matcher(xml);
            if (m.find()) return m.group(1).trim();
        } catch (Throwable ignore) {
        }
        return null;
    }

    private static String resolveUrl(String base, String rel) {
        try {
            return new URL(new URL(base), rel).toString();
        } catch (Throwable t) {
            return rel;
        }
    }

    private static String decodeXml(String s) {
        if (s == null) return "";
        return s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&");
    }

    private static String xmlEscape(String s) {
        if (s == null) return "";
        return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;").replace("'", "&apos;");
    }
}