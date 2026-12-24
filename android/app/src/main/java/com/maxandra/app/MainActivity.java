package com.maxandra.app;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private static final int REQ_PERMS = 1001;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Наш плагин скачивания/установки обновлений (AppUpdate) — регистрируется
        // до super.onCreate, чтобы мост Capacitor его подхватил при инициализации.
        registerPlugin(UpdatePlugin.class);
        registerPlugin(ContactsPickerPlugin.class);
        registerPlugin(ScreenCapturePlugin.class);
        registerPlugin(CacheManagerPlugin.class);
        super.onCreate(savedInstanceState);
        ensureSilentChannel();
        requestRuntimePermissions();
    }

    /**
     * Capacitor LocalNotifications.createChannel без sound оставляет у канала
     * системный звук по умолчанию, поэтому тихий канал для уведомлений при
     * выключенном звуке создаём нативно с setSound(null, null).
     */
    private void ensureSilentChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel existing = nm.getNotificationChannel("silent");
        if (existing != null && existing.getSound() != null) {
            // старый канал с дефолтным звуком пересоздаём без звука
            nm.deleteNotificationChannel("silent");
            existing = null;
        }
        if (existing == null) {
            NotificationChannel ch = new NotificationChannel("silent", "Без звука", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Тихие уведомления");
            ch.setSound(null, null);
            ch.enableVibration(false);
            nm.createNotificationChannel(ch);
        }
    }

    /**
     * Запрашиваем runtime-разрешения для камеры и микрофона.
     * WebView (Capacitor) не сможет вызвать getUserMedia без этих разрешений,
     * даже если они объявлены в AndroidManifest.xml. На Android 6+ (API 23+)
     * опасные разрешения должны быть запрошены и одобрены пользователем во время работы.
     */
    private void requestRuntimePermissions() {
        /* Спрашиваем один раз за установку (флаг в SharedPreferences): иначе при
           каждом холодном старте пользователю показывался диалог разрешений. */
        android.content.SharedPreferences prefs = getSharedPreferences("maxandra", MODE_PRIVATE);
        if (prefs.getBoolean("perms_asked", false)) return;
        String[] perms = {
            Manifest.permission.CAMERA,
            Manifest.permission.RECORD_AUDIO,
        };
        boolean needRequest = false;
        for (String p : perms) {
            if (ContextCompat.checkSelfPermission(this, p) != PackageManager.PERMISSION_GRANTED) {
                needRequest = true;
                break;
            }
        }
        prefs.edit().putBoolean("perms_asked", true).apply();
        if (needRequest) {
            ActivityCompat.requestPermissions(this, perms, REQ_PERMS);
        }
    }
}
