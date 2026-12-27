package com.maxandra.app;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.ContextCompat;
import androidx.core.content.IntentCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Downloads and installs app updates (APK from GitHub Releases).
 * Download runs on a background thread into cacheDir/update.apk with "progress" events.
 * Install uses the PackageInstaller session API (instead of a FileProvider ACTION_VIEW
 * intent): the system installer reads the APK itself, avoids MIUI "couldn't parse the
 * package" FileProvider failures and shows its normal confirmation dialog.
 */
@CapacitorPlugin(name = "AppUpdate")
public class UpdatePlugin extends Plugin {

    private static final String APK_NAME = "update.apk";
    private static final long MAX_APK_BYTES = 300L * 1024 * 1024;
    private File downloadedFile;
    private volatile boolean downloadCancelled = false;
    private volatile HttpURLConnection activeConnection = null;
    private volatile Thread downloadThread = null;
    private BroadcastReceiver installReceiver = null;

    @PluginMethod
    public void downloadApk(PluginCall call) {
        String urlStr = call.getString("url");
        if (urlStr == null || urlStr.isEmpty()) {
            call.reject("Update URL is missing");
            return;
        }
        /* Serialize attempts: cancel the previous download and wait for it to stop
           before starting a new one, otherwise it could delete/overwrite update.apk. */
        Thread prev = downloadThread;
        if (prev != null && prev.isAlive()) {
            downloadCancelled = true;
            HttpURLConnection prevConn = activeConnection;
            if (prevConn != null) {
                try { prevConn.disconnect(); } catch (Exception ignored) { /* noop */ }
            }
            try { prev.join(2500); } catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
            if (prev.isAlive()) {
                call.reject("Previous download is still stopping. Please try again.");
                return;
            }
        }
        downloadCancelled = false;
        final PluginCall savedCall = call;
        Thread worker = new Thread(() -> {
            HttpURLConnection conn = null;
            File out = new File(getContext().getCacheDir(), APK_NAME);
            try {
                if (out.exists()) {
                    out.delete();
                }
                URL url = new URL(urlStr);
                /* HTTPS only (localhost/emulator loopback is allowed for local debugging). */
                boolean local = "localhost".equals(url.getHost()) || "127.0.0.1".equals(url.getHost()) || "10.0.2.2".equals(url.getHost());
                if (!"https".equalsIgnoreCase(url.getProtocol()) && !local) {
                    savedCall.reject("Updates can only be downloaded over HTTPS");
                    return;
                }
                conn = (HttpURLConnection) url.openConnection();
                activeConnection = conn;
                conn.setInstanceFollowRedirects(true);
                conn.setConnectTimeout(30000);
                conn.setReadTimeout(120000);
                conn.setRequestProperty("User-Agent", "MAXandra-Updater");
                if (downloadCancelled) {
                    out.delete();
                    savedCall.reject("Download cancelled", "DOWNLOAD_CANCELLED");
                    return;
                }
                int code = conn.getResponseCode();
                if (code < 200 || code >= 300) {
                    savedCall.reject("Update server responded with code " + code);
                    return;
                }
                if (!"https".equalsIgnoreCase(conn.getURL().getProtocol()) && !local) {
                    savedCall.reject("Update redirect is not HTTPS");
                    return;
                }
                long total = conn.getContentLengthLong();
                if (total > MAX_APK_BYTES) {
                    savedCall.reject("Update file is too large");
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
                        if (downloadCancelled) {
                            fos.close();
                            out.delete();
                            savedCall.reject("Download cancelled", "DOWNLOAD_CANCELLED");
                            return;
                        }
                        fos.write(buf, 0, n);
                        downloaded += n;
                        if (downloaded > MAX_APK_BYTES) {
                            fos.close();
                            out.delete();
                            savedCall.reject("Update file is too large");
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
                if (downloadCancelled) {
                    out.delete();
                    savedCall.reject("Download cancelled", "DOWNLOAD_CANCELLED");
                    return;
                }
                /* Reject truncated/corrupted downloads before handing them to the installer. */
                if (total > 0 && downloaded != total) {
                    out.delete();
                    savedCall.reject("Update download is incomplete (" + downloaded + " of " + total + " bytes)");
                    return;
                }
                if (!isValidUpdateApk(out)) {
                    out.delete();
                    savedCall.reject("Downloaded file is not a valid MAXandra update package");
                    return;
                }
                downloadedFile = out;
                JSObject obj = new JSObject();
                obj.put("path", out.getAbsolutePath());
                obj.put("bytes", downloaded);
                savedCall.resolve(obj);
            } catch (Exception e) {
                if (downloadCancelled) {
                    out.delete();
                    savedCall.reject("Download cancelled", "DOWNLOAD_CANCELLED");
                } else {
                    out.delete();
                    savedCall.reject("Could not download update: " + e.getMessage());
                }
            } finally {
                activeConnection = null;
                if (conn != null) conn.disconnect();
            }
        }, "maxandra-update-download");
        downloadThread = worker;
        worker.start();
    }

    /** Parses the APK archive and checks it is a package for this app. */
    private boolean isValidUpdateApk(File apk) {
        try {
            apk.setReadable(true, false);
            PackageManager pm = getContext().getPackageManager();
            PackageInfo info = pm.getPackageArchiveInfo(apk.getAbsolutePath(), 0);
            return info != null && info.packageName != null
                    && getContext().getPackageName().equals(info.packageName);
        } catch (Exception e) {
            return false;
        }
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        downloadCancelled = true;
        HttpURLConnection c = activeConnection;
        if (c != null) {
            try { c.disconnect(); } catch (Exception ignored) { /* noop */ }
        }
        JSObject obj = new JSObject();
        obj.put("cancelled", true);
        call.resolve(obj);
    }

    @PluginMethod
    public void canInstall(PluginCall call) {
        boolean ok = Build.VERSION.SDK_INT < Build.VERSION_CODES.O
                || getContext().getPackageManager().canRequestPackageInstalls();
        JSObject obj = new JSObject();
        obj.put("granted", ok);
        call.resolve(obj);
    }

    @PluginMethod
    public void installApk(PluginCall call) {
        File apk = downloadedFile;
        if (apk == null) {
            apk = new File(getContext().getCacheDir(), APK_NAME);
        }
        if (!apk.exists() || apk.length() == 0) {
            call.reject("Update file not found. Please download the update again.");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && !getContext().getPackageManager().canRequestPackageInstalls()) {
            try {
                Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getContext().getPackageName()));
                settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(settings);
            } catch (Exception ignored) { /* settings screen unavailable */ }
            call.reject("Allow installs from MAXandra in Android settings, then tap Install again.",
                    "INSTALL_PERMISSION");
            return;
        }
        final File apkFile = apk;
        final long expectedSize = apkFile.length();
        new Thread(() -> {
            PackageInstaller.Session session = null;
            try {
                if (!isValidUpdateApk(apkFile)) {
                    apkFile.delete();
                    downloadedFile = null;
                    call.reject("The update file is corrupted. Please download it again.");
                    return;
                }
                Context ctx = getContext();
                PackageInstaller installer = ctx.getPackageManager().getPackageInstaller();
                if (installer == null) {
                    call.reject("The system installer is unavailable");
                    return;
                }
                PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(
                        PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                params.setSize(expectedSize);
                int sessionId = installer.createSession(params);
                session = installer.openSession(sessionId);
                long written = 0;
                try (InputStream in = new FileInputStream(apkFile);
                     OutputStream out = session.openWrite("base.apk", 0, expectedSize)) {
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        out.write(buf, 0, n);
                        written += n;
                    }
                    out.flush();
                    session.fsync(out);
                }
                if (written != expectedSize) {
                    throw new IllegalStateException("APK copy is incomplete");
                }
                registerInstallReceiver(call, sessionId);
                Intent statusIntent = new Intent(ctx.getPackageName() + ".INSTALL_STATUS");
                statusIntent.setPackage(ctx.getPackageName());
                int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE;
                PendingIntent pending = PendingIntent.getBroadcast(ctx, sessionId, statusIntent, piFlags);
                session.commit(pending.getIntentSender());
                session = null;
                JSObject obj = new JSObject();
                obj.put("opened", true);
                obj.put("sessionId", sessionId);
                call.resolve(obj);
            } catch (Exception e) {
                if (session != null) {
                    try { session.abandon(); } catch (Exception ignored) { /* noop */ }
                }
                String msg = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
                call.reject("Could not start the installer: " + msg);
            }
        }, "maxandra-update-install").start();
    }

    private void registerInstallReceiver(PluginCall call, int sessionId) {
        unregisterInstallReceiver();
        BroadcastReceiver receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
                String message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
                if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                    /* System confirmation dialog: launch the installer's own activity. */
                    Intent confirm = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent.class);
                    if (confirm != null) {
                        confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        try { context.startActivity(confirm); } catch (Exception e) {
                            emitInstallStatus("failure", "Could not open the confirmation dialog", status);
                            unregisterInstallReceiver();
                        }
                    } else {
                        emitInstallStatus("failure", "Installer confirmation is missing", status);
                        unregisterInstallReceiver();
                    }
                    return;
                }
                unregisterInstallReceiver();
                if (status == PackageInstaller.STATUS_SUCCESS) {
                    emitInstallStatus("success", "", status);
                } else {
                    emitInstallStatus("failure", installErrorMessage(status, message), status);
                }
            }
        };
        IntentFilter filter = new IntentFilter(getContext().getPackageName() + ".INSTALL_STATUS");
        try {
            ContextCompat.registerReceiver(getContext(), receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED);
            installReceiver = receiver;
        } catch (Exception e) {
            installReceiver = null;
        }
    }

    private void unregisterInstallReceiver() {
        BroadcastReceiver r = installReceiver;
        installReceiver = null;
        if (r != null) {
            try { getContext().unregisterReceiver(r); } catch (Exception ignored) { /* noop */ }
        }
    }

    private void emitInstallStatus(String status, String message, int code) {
        JSObject data = new JSObject();
        data.put("status", status);
        data.put("message", message == null ? "" : message);
        data.put("code", code);
        notifyListeners("installStatus", data);
    }

    private String installErrorMessage(int status, String fallback) {
        switch (status) {
            case PackageInstaller.STATUS_FAILURE_BLOCKED:
                return "Install was blocked by the system";
            case PackageInstaller.STATUS_FAILURE_ABORTED:
                return "Install was cancelled";
            case PackageInstaller.STATUS_FAILURE_CONFLICT:
                return "The update conflicts with the installed app";
            case PackageInstaller.STATUS_FAILURE_STORAGE:
                return "Not enough storage to install the update";
            case PackageInstaller.STATUS_FAILURE_INCOMPATIBLE:
                return "The update is not compatible with this device";
            case PackageInstaller.STATUS_FAILURE_TIMEOUT:
                return "Install timed out";
            case PackageInstaller.STATUS_FAILURE_INVALID:
                return "The update package is invalid or corrupted";
            default:
                return fallback != null && !fallback.isEmpty() ? fallback : "The update could not be installed";
        }
    }

    @Override
    protected void handleOnDestroy() {
        unregisterInstallReceiver();
        super.handleOnDestroy();
    }
}
