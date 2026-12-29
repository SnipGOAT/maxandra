package com.maxandra.app;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    private static final int REQ_PERMS = 1001;
    /* Данные уведомления, которым запущено приложение (cold start): FCM или локальное. */
    private static JSONObject launchNotificationData = null;

    /** Вызывается из LaunchNotificationPlugin один раз при инициализации push в JS. */
    public static synchronized JSONObject consumeLaunchNotification() {
        JSONObject data = launchNotificationData;
        launchNotificationData = null;
        return data;
    }

    /** Штатные плагины не читают стартовый intent — сохраняем его данные сами. */
    private void captureLaunchNotification(Intent intent) {
        if (intent == null) return;
        Bundle extras = intent.getExtras();
        if (extras == null) return;
        try {
            JSONObject data = new JSONObject();
            if (extras.containsKey("google.message_id")) {
                for (String key : extras.keySet()) {
                    if ("google.message_id".equals(key)) continue;
                    Object value = extras.get(key);
                    if (value != null) data.put(key, String.valueOf(value));
                }
                intent.removeExtra("google.message_id");
                launchNotificationData = data;
            } else if (extras.containsKey("LocalNotificationId") && extras.containsKey("LocalNotficationObject")) {
                Object raw = extras.get("LocalNotficationObject");
                if (raw != null) {
                    JSONObject notif = new JSONObject(String.valueOf(raw));
                    JSONObject extra = notif.optJSONObject("extra");
                    if (extra != null) {
                        Iterator<String> keys = extra.keys();
                        while (keys.hasNext()) {
                            String key = keys.next();
                            data.put(key, String.valueOf(extra.opt(key)));
                        }
                    }
                }
                intent.removeExtra("LocalNotificationId");
                intent.removeExtra("LocalNotficationObject");
                intent.removeExtra("LocalNotificationUserAction");
                if (data.length() > 0) launchNotificationData = data;
            }
        } catch (Exception ignored) { /* повреждённые extras не должны ронять запуск */ }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Наш плагин скачивания/установки обновлений (AppUpdate) — регистрируется
        // до super.onCreate, чтобы мост Capacitor его подхватил при инициализации.
        registerPlugin(UpdatePlugin.class);
        registerPlugin(ContactsPickerPlugin.class);
        registerPlugin(ScreenCapturePlugin.class);
        registerPlugin(CacheManagerPlugin.class);
        registerPlugin(SystemInfoPlugin.class);
        registerPlugin(FileDownloadPlugin.class);
        registerPlugin(LaunchNotificationPlugin.class);
        super.onCreate(savedInstanceState);
        captureLaunchNotification(getIntent());
        ensureNotificationChannels();
        requestRuntimePermissions();
    }

    /**
     * Каналы уведомлений создаём нативно ещё до загрузки WebView: FCM в фоне и
     * при полностью закрытом приложении использует именно их (звук messages/
     * calls_v2, importance HIGH для heads-up, silent без звука и вибрации).
     */
    private void ensureNotificationChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null) return;

        ensureChannel(nm, "messages", "Messages", "New message notifications", true, true);
        ensureChannel(nm, "messages_no_vib", "Messages (no vibration)", "New message notifications without vibration", false, true);
        ensureChannel(nm, "calls_v2", "Calls", "Incoming calls", true, true);
        ensureChannel(nm, "calls_v2_no_vib", "Calls (no vibration)", "Incoming calls without vibration", false, true);
        ensureChannel(nm, "silent", "Silent", "Quiet notifications", false, false);
    }

    private void ensureChannel(NotificationManager nm, String id, String name, String description, boolean vibrate, boolean withSound) {
        NotificationChannel existing = nm.getNotificationChannel(id);
        boolean needsRecreate = false;
        if (existing != null) {
            if (!name.contentEquals(existing.getName())) needsRecreate = true;
            if (withSound && existing.getSound() == null) needsRecreate = true;
            if (!withSound && existing.getSound() != null) needsRecreate = true;
            if (!vibrate && existing.shouldVibrate()) needsRecreate = true;
        }
        if (needsRecreate) {
            nm.deleteNotificationChannel(id);
            existing = null;
        }
        if (existing != null) return;

        int importance = withSound ? NotificationManager.IMPORTANCE_HIGH : NotificationManager.IMPORTANCE_LOW;
        NotificationChannel ch = new NotificationChannel(id, name, importance);
        ch.setDescription(description);
        ch.enableVibration(vibrate);
        ch.enableLights(false);
        if (withSound) {
            Uri soundUri = Uri.parse(ContentResolver.SCHEME_ANDROID_RESOURCE + "://" + getPackageName() + "/raw/notification_sound");
            AudioAttributes attrs = new AudioAttributes.Builder()
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                    .build();
            ch.setSound(soundUri, attrs);
            ch.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
        } else {
            ch.setSound(null, null);
        }
        nm.createNotificationChannel(ch);
    }

    /**
     * Запрашиваем runtime-разрешения для камеры и микрофона.
     * WebView (Capacitor) не сможет вызвать getUserMedia без этих разрешений,
     * даже если они объявлены в AndroidManifest.xml. На Android 6+ (API 23+)
     * опасные разрешения должны быть запрошены и одобрены пользователем во время работы.
     */
    private void requestRuntimePermissions() {
        /* Спрашиваем один раз за установку (флаг в SharedPreferences): иначе при
           каждом холодном старте пользователю показывался диалог разрешений.
           POST_NOTIFICATIONS запрашиваем в том же системном запросе, что и камеру/микрофон,
           иначе PushNotifications.requestPermissions() во время входа получал ошибку
           «Can request only one set of permissions at a time» и push-токен не регистрировался. */
        android.content.SharedPreferences prefs = getSharedPreferences("maxandra", MODE_PRIVATE);
        List<String> perms = new ArrayList<>();
        if (!prefs.getBoolean("perms_asked", false)) {
            perms.add(Manifest.permission.CAMERA);
            perms.add(Manifest.permission.RECORD_AUDIO);
            perms.add(Manifest.permission.ACCESS_FINE_LOCATION);
            perms.add(Manifest.permission.ACCESS_COARSE_LOCATION);
            prefs.edit().putBoolean("perms_asked", true).apply();
        }
        if (Build.VERSION.SDK_INT >= 33
                && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                && !prefs.getBoolean("notif_perm_asked", false)) {
            perms.add(Manifest.permission.POST_NOTIFICATIONS);
            prefs.edit().putBoolean("notif_perm_asked", true).apply();
        }
        if (perms.isEmpty()) return;
        boolean needRequest = false;
        for (String p : perms) {
            if (ContextCompat.checkSelfPermission(this, p) != PackageManager.PERMISSION_GRANTED) {
                needRequest = true;
                break;
            }
        }
        if (needRequest) {
            ActivityCompat.requestPermissions(this, perms.toArray(new String[0]), REQ_PERMS);
        }
    }
}
