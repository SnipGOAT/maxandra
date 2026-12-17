package com.maxandra.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Скачивание и установка обновления приложения (APK из GitHub Releases).
 * Скачивание идёт в фоне в cacheDir/update.apk, прогресс — событием "progress"
 * (percent 0..100). Установка открывает системный установщик Android
 * (пользователь подтверждает сам — так требует Android для sideload).
 */
@CapacitorPlugin(name = "AppUpdate")
public class UpdatePlugin extends Plugin {

    private static final String APK_NAME = "update.apk";
    private static final long MAX_APK_BYTES = 300L * 1024 * 1024; // 300 МБ — защита от бесконечной/подменённой загрузки
    private File downloadedFile;

    @PluginMethod
    public void downloadApk(PluginCall call) {
        String urlStr = call.getString("url");
        if (urlStr == null || urlStr.isEmpty()) {
            call.reject("Не указан URL обновления");
            return;
        }
        final PluginCall savedCall = call;
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                File out = new File(getContext().getCacheDir(), APK_NAME);
                if (out.exists()) {
                    out.delete();
                }
                URL url = new URL(urlStr);
                /* Только HTTPS (исключение — локальная отладка localhost/10.0.2.2). */
                boolean local = "localhost".equals(url.getHost()) || "127.0.0.1".equals(url.getHost()) || "10.0.2.2".equals(url.getHost());
                if (!"https".equalsIgnoreCase(url.getProtocol()) && !local) {
                    savedCall.reject("Обновление можно скачать только по HTTPS");
                    return;
                }
                conn = (HttpURLConnection) url.openConnection();
                conn.setInstanceFollowRedirects(true);
                conn.setConnectTimeout(30000);
                conn.setReadTimeout(120000);
                conn.setRequestProperty("User-Agent", "MAXandra-Updater");
                int code = conn.getResponseCode();
                if (code < 200 || code >= 300) {
                    savedCall.reject("Сервер обновления ответил с кодом " + code);
                    return;
                }
                if (!"https".equalsIgnoreCase(conn.getURL().getProtocol()) && !local) {
                    savedCall.reject("Редирект обновления не на HTTPS");
                    return;
                }
                long total = conn.getContentLengthLong();
                if (total > MAX_APK_BYTES) {
                    savedCall.reject("Файл обновления слишком большой");
                    return;
                }
                long downloaded = 0;
                long lastNotifyAt = 0;
                int lastPercent = -1;
                try (InputStream in = conn.getInputStream();
                     FileOutputStream fos = new FileOutputStream(out)) {
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        fos.write(buf, 0, n);
                        downloaded += n;
                        if (downloaded > MAX_APK_BYTES) {
                            fos.close();
                            out.delete();
                            savedCall.reject("Файл обновления слишком большой");
                            return;
                        }
                        if (total > 0) {
                            int percent = (int) (downloaded * 100 / total);
                            long now = System.currentTimeMillis();
                            if (percent != lastPercent && now - lastNotifyAt >= 150) {
                                lastPercent = percent;
                                lastNotifyAt = now;
                                JSObject progress = new JSObject();
                                progress.put("percent", percent);
                                notifyListeners("progress", progress);
                            }
                        }
                    }
                }
                downloadedFile = out;
                JSObject obj = new JSObject();
                obj.put("path", out.getAbsolutePath());
                obj.put("bytes", downloaded);
                savedCall.resolve(obj);
            } catch (Exception e) {
                savedCall.reject("Не удалось скачать обновление: " + e.getMessage());
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    @PluginMethod
    public void installApk(PluginCall call) {
        File apk = downloadedFile;
        if (apk == null) {
            apk = new File(getContext().getCacheDir(), APK_NAME);
        }
        if (!apk.exists() || apk.length() == 0) {
            call.reject("Файл обновления не найден. Скачайте обновление ещё раз.");
            return;
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    && !getContext().getPackageManager().canRequestPackageInstalls()) {
                Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getContext().getPackageName()));
                settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(settings);
                call.reject("Разрешите установку из MAXandra в настройках Android и нажмите «Установить» ещё раз.",
                        "INSTALL_PERMISSION");
                return;
            }
            Uri uri = FileProvider.getUriForFile(getContext(),
                    getContext().getPackageName() + ".fileprovider", apk);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject obj = new JSObject();
            obj.put("opened", true);
            call.resolve(obj);
        } catch (Exception e) {
            call.reject("Не удалось открыть установщик: " + e.getMessage());
        }
    }
}
