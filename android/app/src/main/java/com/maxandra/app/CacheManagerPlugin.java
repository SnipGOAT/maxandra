package com.maxandra.app;

import android.app.Activity;
import android.webkit.WebView;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;

/**
 * Управление памятью (только нативное приложение): очищает скачанные на устройство
 * файлы — HTTP-кэш WebView (фото, видео, музыка, документы) и cacheDir приложения.
 * Данные аккаунта (SQLite/IndexedDB, настройки, вход) и переписка не затрагиваются:
 * сообщения остаются в интерфейсе, а медиа скачивается заново при открытии.
 */
@CapacitorPlugin(name = "CacheManager")
public class CacheManagerPlugin extends Plugin {

    @PluginMethod
    public void clearCache(PluginCall call) {
        try {
            Activity activity = getActivity();
            final WebView webView = getBridge().getWebView();
            Runnable clearUi = () -> {
                if (webView != null) {
                    try { webView.clearCache(true); } catch (Exception ignored) { }
                }
                new Thread(() -> {
                    try {
                        // Даём WebView завершить удаление дискового кэша, затем чистим cacheDir.
                        Thread.sleep(150);
                        deleteChildren(getContext().getCacheDir());
                        JSObject ret = new JSObject();
                        ret.put("cleared", true);
                        call.resolve(ret);
                    } catch (Exception e) {
                        call.reject("Не удалось очистить кэш: " + e.getMessage());
                    }
                }).start();
            };
            if (activity != null) activity.runOnUiThread(clearUi);
            else clearUi.run();
        } catch (Exception e) {
            call.reject("Не удалось очистить кэш: " + e.getMessage());
        }
    }

    private void deleteChildren(File dir) {
        if (dir == null) return;
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) deleteRecursively(f);
    }

    private void deleteRecursively(File f) {
        if (f == null) return;
        if (f.isDirectory()) {
            File[] files = f.listFiles();
            if (files != null) for (File c : files) deleteRecursively(c);
        }
        try { f.delete(); } catch (Exception ignored) { }
    }
}
