package com.maxandra.app;

import android.app.Activity;
import android.webkit.WebView;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Управление памятью (только нативное приложение): показывает размер скачанного
 * кэша по категориям и очищает выбранные категории (HTTP-кэш WebView и cacheDir).
 * Данные аккаунта (SQLite/IndexedDB, настройки, вход) и переписка не затрагиваются:
 * сообщения остаются в интерфейсе, а медиа скачивается заново при открытии.
 */
@CapacitorPlugin(name = "CacheManager")
public class CacheManagerPlugin extends Plugin {

    private static final String[] CATEGORY_KEYS = { "images", "stickers", "gifs", "other" };
    private static final Set<String> CATEGORY_SET = new HashSet<>(Arrays.asList(CATEGORY_KEYS));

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

    @PluginMethod
    public void getStats(PluginCall call) {
        new Thread(() -> {
            try {
                call.resolve(computeStats());
            } catch (Exception e) {
                call.reject("Не удалось получить статистику памяти: " + e.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void clearCategories(PluginCall call) {
        Set<String> want = new HashSet<>();
        JSArray arr = call.getArray("categories");
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) {
                Object item = arr.opt(i);
                if (item instanceof String && CATEGORY_SET.contains(item)) {
                    want.add((String) item);
                }
            }
        }
        if (arr == null || arr.length() == 0) {
            want.addAll(CATEGORY_SET);
        }
        final Set<String> selectedCats = want;
        final boolean fullClear = want.containsAll(CATEGORY_SET);

        new Thread(() -> {
            try {
                long freedBytes = 0;
                if (fullClear) {
                    Activity activity = getActivity();
                    Runnable clearUi = () -> {
                        WebView webView = getBridge().getWebView();
                        if (webView != null) {
                            try { webView.clearCache(true); } catch (Exception ignored) { }
                        }
                    };
                    if (activity != null) activity.runOnUiThread(clearUi);
                    else clearUi.run();
                    try { Thread.sleep(150); } catch (InterruptedException ie) { Thread.currentThread().interrupt(); }
                }

                if (!selectedCats.isEmpty()) {
                    for (File f : collectFiles()) {
                        if (!selectedCats.contains(categoryOf(f))) continue;
                        long size = f.length();
                        boolean deleted = false;
                        try { deleted = f.delete(); } catch (Exception ignored) { }
                        if (!deleted) deleted = !f.exists();
                        if (deleted) freedBytes += size;
                    }
                    for (File root : cacheRoots()) {
                        pruneEmptyDirs(root, root);
                    }
                }

                JSObject ret = new JSObject();
                ret.put("cleared", true);
                ret.put("freedBytes", freedBytes);
                ret.put("stats", computeStats());
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Не удалось очистить выбранные категории: " + e.getMessage());
            }
        }).start();
    }

    private List<File> cacheRoots() {
        List<File> roots = new ArrayList<>();
        try {
            File internal = getContext().getCacheDir();
            if (internal != null) roots.add(internal);
            File external = getContext().getExternalCacheDir();
            if (external != null) roots.add(external);
            File dataDir = new File(getContext().getApplicationInfo().dataDir);
            roots.add(new File(dataDir, "app_webview/Default/Cache/Cache_Data"));
            roots.add(new File(dataDir, "app_webview/Default/HTTP Cache/Cache_Data"));
        } catch (Exception ignored) { }
        return roots;
    }

    private List<File> collectFiles() {
        Map<String, File> byCanonicalPath = new LinkedHashMap<>();
        Set<String> visitedDirs = new HashSet<>();
        for (File root : cacheRoots()) {
            collectInto(root, byCanonicalPath, visitedDirs);
        }
        return new ArrayList<>(byCanonicalPath.values());
    }

    private void collectInto(File file, Map<String, File> out, Set<String> visitedDirs) {
        if (file == null) return;
        try {
            if (!file.exists()) return;
            String canon = canonicalPath(file);
            if (file.isDirectory()) {
                String name = file.getName();
                if (name.equalsIgnoreCase("oat") || name.equalsIgnoreCase("dalvik")) return;
                if (!visitedDirs.add(canon)) return;
                File[] children = file.listFiles();
                if (children != null) {
                    for (File child : children) collectInto(child, out, visitedDirs);
                }
                return;
            }
            if (!isExcludedFile(file)) {
                out.put(canon, file);
            }
        } catch (Exception ignored) { }
    }

    private boolean isExcludedFile(File file) {
        String name = file.getName();
        if (name.equalsIgnoreCase("update.apk")) return true;
        if (name.equals("index") || name.equals("the-real-index")) return true;
        return false;
    }

    private String canonicalPath(File file) {
        try { return file.getCanonicalPath(); } catch (Exception e) { return file.getAbsolutePath(); }
    }

    private void pruneEmptyDirs(File dir, File root) {
        if (dir == null || root == null) return;
        try {
            if (!dir.isDirectory()) return;
            File[] children = dir.listFiles();
            if (children != null) {
                for (File child : children) {
                    if (!child.isDirectory()) continue;
                    String name = child.getName();
                    if (name.equalsIgnoreCase("oat") || name.equalsIgnoreCase("dalvik")) continue;
                    pruneEmptyDirs(child, root);
                }
            }
            if (!canonicalPath(dir).equals(canonicalPath(root))) {
                String[] left = dir.list();
                if (left != null && left.length == 0) {
                    try { dir.delete(); } catch (Exception ignored) { }
                }
            }
        } catch (Exception ignored) { }
    }

    private String categoryOf(File file) {
        byte[] head = new byte[2048];
        int len = 0;
        try (FileInputStream in = new FileInputStream(file)) {
            while (len < head.length) {
                int r = in.read(head, len, head.length - len);
                if (r <= 0) break;
                len += r;
            }
        } catch (Exception ignored) { }

        String name = file.getName().toLowerCase(Locale.ROOT);
        String path = file.getPath().toLowerCase(Locale.ROOT);
        String ascii = new String(head, 0, len, StandardCharsets.ISO_8859_1).toLowerCase(Locale.ROOT);
        String ascii1024 = len > 1024 ? ascii.substring(0, 1024) : ascii;

        if (name.endsWith(".gif") || startsWithAscii(head, len, "GIF87a") || startsWithAscii(head, len, "GIF89a")
                || containsBytes(head, len, new byte[]{'G', 'I', 'F', '8', '7', 'a'}, 1024)
                || containsBytes(head, len, new byte[]{'G', 'I', 'F', '8', '9', 'a'}, 1024)
                || ascii1024.contains("image/gif")) {
            return "gifs";
        }
        if (path.contains("sticker") || name.endsWith(".svg") || ascii.contains("image/svg")
                || ascii.trim().startsWith("<svg")) {
            return "stickers";
        }
        boolean extImage = name.endsWith(".png") || name.endsWith(".jpg") || name.endsWith(".jpeg")
                || name.endsWith(".webp") || name.endsWith(".avif") || name.endsWith(".bmp");
        // В Simple Cache WebView тело ответа идёт после URL ключа (~400–900 байт), поэтому сигнатуру ищем в окне 1024 байт, а не только с offset 0.
        boolean magicImage = isPng(head, len) || isJpeg(head, len) || isWebp(head, len)
                || containsBytes(head, len, new byte[]{(byte)0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A}, 1024)
                || containsBytes(head, len, new byte[]{(byte)0xFF, (byte)0xD8, (byte)0xFF}, 1024)
                || containsWebpInWindow(head, len, 1024)
                || ascii.contains("image/png") || ascii.contains("image/jpeg") || ascii.contains("image/webp");
        if (extImage || magicImage) {
            return "images";
        }
        return "other";
    }

    private boolean containsBytes(byte[] hay, int len, byte[] needle, int maxWindow) {
        int limit = Math.min(len, maxWindow);
        if (needle.length == 0 || limit < needle.length) return false;
        for (int i = 0; i <= limit - needle.length; i++) {
            boolean match = true;
            for (int j = 0; j < needle.length; j++) {
                if (hay[i + j] != needle[j]) { match = false; break; }
            }
            if (match) return true;
        }
        return false;
    }

    private boolean containsWebpInWindow(byte[] h, int len, int maxWindow) {
        int limit = Math.min(len, maxWindow);
        for (int i = 0; i + 12 <= limit; i++) {
            if (h[i] == 'R' && h[i + 1] == 'I' && h[i + 2] == 'F' && h[i + 3] == 'F'
                    && h[i + 8] == 'W' && h[i + 9] == 'E' && h[i + 10] == 'B' && h[i + 11] == 'P') return true;
        }
        return false;
    }

    private boolean startsWithAscii(byte[] head, int len, String magic) {
        if (len < magic.length()) return false;
        for (int i = 0; i < magic.length(); i++) {
            if ((head[i] & 0xFF) != magic.charAt(i)) return false;
        }
        return true;
    }

    private boolean isPng(byte[] h, int n) {
        return n >= 4 && (h[0] & 0xFF) == 0x89 && h[1] == 'P' && h[2] == 'N' && h[3] == 'G';
    }

    private boolean isJpeg(byte[] h, int n) {
        return n >= 3 && (h[0] & 0xFF) == 0xFF && (h[1] & 0xFF) == 0xD8 && (h[2] & 0xFF) == 0xFF;
    }

    private boolean isWebp(byte[] h, int n) {
        return n >= 12 && h[0] == 'R' && h[1] == 'I' && h[2] == 'F' && h[3] == 'F'
                && h[8] == 'W' && h[9] == 'E' && h[10] == 'B' && h[11] == 'P';
    }

    private JSObject computeStats() {
        Map<String, long[]> agg = new HashMap<>();
        for (String key : CATEGORY_KEYS) agg.put(key, new long[2]);

        long totalBytes = 0;
        for (File f : collectFiles()) {
            String cat = categoryOf(f);
            long size = f.length();
            long[] bucket = agg.get(cat);
            if (bucket != null) {
                bucket[0] += size;
                bucket[1] += 1;
            }
            totalBytes += size;
        }

        JSObject categories = new JSObject();
        for (String key : CATEGORY_KEYS) {
            long[] bucket = agg.get(key);
            JSObject item = new JSObject();
            item.put("bytes", bucket != null ? bucket[0] : 0L);
            item.put("count", bucket != null ? bucket[1] : 0L);
            categories.put(key, item);
        }
        JSObject result = new JSObject();
        result.put("totalBytes", totalBytes);
        result.put("categories", categories);
        return result;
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
