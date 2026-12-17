package com.maxandra.app;

import android.Manifest;
import android.content.pm.PackageManager;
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
        super.onCreate(savedInstanceState);
        requestRuntimePermissions();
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
