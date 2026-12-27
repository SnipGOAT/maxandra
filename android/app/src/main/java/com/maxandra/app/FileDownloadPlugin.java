package com.maxandra.app;

import android.Manifest;
import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;

import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Сохранение скачанных файлов в выбранное пользователем место:
 *  - "ask"       — системный диалог выбора файла (SAF ACTION_CREATE_DOCUMENT);
 *  - "downloads" — папка «Загрузки/MAXandra» (MediaStore на Android 10+);
 *  - "documents" — папка «Документы/MAXandra».
 * Скачивание идёт в фоне с HTTPS-проверкой (localhost/10.0.2.2 разрешены для отладки).
 */
@CapacitorPlugin(
    name = "FileDownload",
    permissions = {
        @Permission(alias = "storage", strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE })
    }
)
public class FileDownloadPlugin extends Plugin {

    private static final long MAX_BYTES = 1024L * 1024 * 1024; // 1 ГБ

    private static String sanitizeName(String raw) {
        String name = raw == null ? "" : raw;
        name = name.replace('\\', '_').replace('/', '_').replace("\u0000", "");
        name = name.replaceAll("[\\r\\n\\t]", " ").trim();
        if (name.isEmpty()) name = "file";
        if (name.length() > 120) {
            String ext = "";
            int dot = name.lastIndexOf('.');
            if (dot > 0 && dot < name.length() - 1) ext = name.substring(dot);
            if (ext.length() > 16) ext = "";
            name = name.substring(0, 120 - ext.length()) + ext;
        }
        return name;
    }

    private static String mimeOrDefault(String mime) {
        if (mime != null && !mime.trim().isEmpty()) return mime.trim();
        return "application/octet-stream";
    }

    private void validateUrl(String urlStr) throws Exception {
        URL url = new URL(urlStr);
        boolean local = "localhost".equals(url.getHost()) || "127.0.0.1".equals(url.getHost()) || "10.0.2.2".equals(url.getHost());
        String proto = url.getProtocol() == null ? "" : url.getProtocol().toLowerCase();
        if (!"https".equals(proto) && !(local && "http".equals(proto))) {
            throw new Exception("Файл можно скачать только по HTTPS");
        }
    }

    private HttpURLConnection openConnection(String urlStr) throws Exception {
        validateUrl(urlStr);
        URL url = new URL(urlStr);
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setInstanceFollowRedirects(true);
        conn.setConnectTimeout(30000);
        conn.setReadTimeout(120000);
        conn.setRequestProperty("User-Agent", "MAXandra-Downloader");
        int code = conn.getResponseCode();
        if (code < 200 || code >= 300) {
            conn.disconnect();
            throw new Exception("Сервер ответил с кодом " + code);
        }
        boolean local = "localhost".equals(conn.getURL().getHost()) || "127.0.0.1".equals(conn.getURL().getHost()) || "10.0.2.2".equals(conn.getURL().getHost());
        String proto = conn.getURL().getProtocol() == null ? "" : conn.getURL().getProtocol().toLowerCase();
        if (!"https".equals(proto) && !(local && "http".equals(proto))) {
            conn.disconnect();
            throw new Exception("Редирект не на HTTPS");
        }
        return conn;
    }

    private void copyLimited(HttpURLConnection conn, OutputStream out) throws Exception {
        long total = 0;
        try (InputStream in = conn.getInputStream()) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) != -1) {
                total += n;
                if (total > MAX_BYTES) throw new Exception("Файл слишком большой");
                out.write(buf, 0, n);
            }
        }
        out.flush();
    }

    @PluginMethod
    public void saveFile(PluginCall call) {
        String url = call.getString("url");
        String fileName = sanitizeName(call.getString("fileName"));
        String mime = mimeOrDefault(call.getString("mimeType"));
        String location = call.getString("location");
        if (location == null || location.isEmpty()) location = "ask";
        if (url == null || url.isEmpty()) {
            call.reject("Не указан адрес файла");
            return;
        }
        try {
            validateUrl(url);
        } catch (Exception e) {
            call.reject(e.getMessage());
            return;
        }
        if ("ask".equals(location)) {
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType(mime);
            intent.putExtra(Intent.EXTRA_TITLE, fileName);
            startActivityForResult(call, intent, "createDocumentResult");
            return;
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
                && getPermissionState("storage") != PermissionState.GRANTED) {
            requestPermissionForAlias("storage", call, "storagePermissionResult");
            return;
        }
        final String targetLocation = location;
        final String finalMime = mime;
        final String finalName = fileName;
        doDirectDownload(call, url, finalName, finalMime, targetLocation);
    }

    @PermissionCallback
    private void storagePermissionResult(PluginCall call) {
        if (getPermissionState("storage") != PermissionState.GRANTED) {
            call.reject("Нужно разрешение на запись файлов в память устройства");
            return;
        }
        String url = call.getString("url");
        String fileName = sanitizeName(call.getString("fileName"));
        String mime = mimeOrDefault(call.getString("mimeType"));
        String location = call.getString("location");
        if (location == null || location.isEmpty() || "ask".equals(location)) location = "downloads";
        doDirectDownload(call, url, fileName, mime, location);
    }

    private void doDirectDownload(PluginCall call, String url, String fileName, String mime, String location) {
        new Thread(() -> {
            HttpURLConnection conn = null;
            Uri inserted = null;
            File legacyFile = null;
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentResolver resolver = getContext().getContentResolver();
                    boolean docs = "documents".equals(location);
                    Uri collection = docs
                            ? MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                            : MediaStore.Downloads.EXTERNAL_CONTENT_URI;
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.MediaColumns.DISPLAY_NAME, fileName);
                    values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                    values.put(MediaStore.MediaColumns.RELATIVE_PATH,
                            (docs ? Environment.DIRECTORY_DOCUMENTS : Environment.DIRECTORY_DOWNLOADS) + "/MAXandra");
                    values.put(MediaStore.MediaColumns.IS_PENDING, 1);
                    inserted = resolver.insert(collection, values);
                    if (inserted == null) throw new Exception("Не удалось создать файл в хранилище");
                    conn = openConnection(url);
                    try (OutputStream out = resolver.openOutputStream(inserted)) {
                        if (out == null) throw new Exception("Не удалось открыть файл для записи");
                        copyLimited(conn, out);
                    }
                    ContentValues done = new ContentValues();
                    done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                    resolver.update(inserted, done, null, null);
                    JSObject res = new JSObject();
                    res.put("saved", true);
                    res.put("name", fileName);
                    res.put("uri", inserted.toString());
                    res.put("location", location);
                    call.resolve(res);
                    return;
                }
                /* Android 7–9: прямая запись в публичную папку (с разрешением WRITE_EXTERNAL_STORAGE). */
                File baseDir = Environment.getExternalStoragePublicDirectory(
                        "documents".equals(location) ? Environment.DIRECTORY_DOCUMENTS : Environment.DIRECTORY_DOWNLOADS);
                File dir = new File(baseDir, "MAXandra");
                if (!dir.exists() && !dir.mkdirs()) throw new Exception("Не удалось создать папку MAXandra");
                File outFile = new File(dir, fileName);
                int suffix = 1;
                String stem = fileName;
                String ext = "";
                int dot = fileName.lastIndexOf('.');
                if (dot > 0) { stem = fileName.substring(0, dot); ext = fileName.substring(dot); }
                while (outFile.exists()) {
                    outFile = new File(dir, stem + " (" + suffix + ")" + ext);
                    suffix++;
                }
                legacyFile = outFile;
                conn = openConnection(url);
                try (OutputStream out = new FileOutputStream(outFile)) {
                    copyLimited(conn, out);
                }
                JSObject res = new JSObject();
                res.put("saved", true);
                res.put("name", outFile.getName());
                res.put("path", outFile.getAbsolutePath());
                res.put("location", location);
                call.resolve(res);
            } catch (Exception e) {
                if (inserted != null) {
                    try { getContext().getContentResolver().delete(inserted, null, null); } catch (Exception ignored) { /* noop */ }
                }
                if (legacyFile != null) {
                    try { //noinspection ResultOfMethodCallIgnored
                        legacyFile.delete();
                    } catch (Exception ignored) { /* noop */ }
                }
                call.reject("Не удалось сохранить файл: " + e.getMessage());
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    @ActivityCallback
    private void createDocumentResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            JSObject res = new JSObject();
            res.put("saved", false);
            res.put("cancelled", true);
            call.resolve(res);
            return;
        }
        final Uri uri = result.getData().getData();
        final String url = call.getString("url");
        if (uri == null || url == null || url.isEmpty()) {
            call.reject("Не удалось сохранить файл");
            return;
        }
        new Thread(() -> {
            HttpURLConnection conn = null;
            File tmp = null;
            try {
                /* Сначала качаем во временный файл: пользовательский документ (его
                   могли выбрать для перезаписи) открываем только после успешной загрузки. */
                conn = openConnection(url);
                tmp = File.createTempFile("maxandra-dl-", ".tmp", getContext().getCacheDir());
                try (OutputStream tmpOut = new FileOutputStream(tmp)) {
                    copyLimited(conn, tmpOut);
                }
                ContentResolver resolver = getContext().getContentResolver();
                try (InputStream in = new java.io.FileInputStream(tmp);
                     OutputStream out = resolver.openOutputStream(uri)) {
                    if (out == null) throw new Exception("Не удалось открыть файл для записи");
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
                    out.flush();
                }
                JSObject res = new JSObject();
                res.put("saved", true);
                res.put("uri", uri.toString());
                res.put("location", "ask");
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Не удалось сохранить файл: " + e.getMessage());
            } finally {
                if (conn != null) conn.disconnect();
                if (tmp != null) {
                    try { //noinspection ResultOfMethodCallIgnored
                        tmp.delete();
                    } catch (Exception ignored) { /* noop */ }
                }
            }
        }, "maxandra-file-download").start();
    }
}
