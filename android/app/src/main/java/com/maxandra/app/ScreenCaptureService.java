package com.maxandra.app;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.SystemClock;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.view.WindowManager;

import androidx.core.app.NotificationCompat;

import java.io.ByteArrayOutputStream;
import java.nio.Buffer;

/**
 * Foreground-сервис MediaProjection: захватывает экран в VirtualDisplay,
 * читает кадры из ImageReader и отправляет JPEG в ScreenCapturePlugin.frameSink.
 */
public class ScreenCaptureService extends Service {

    private static final String CHANNEL_ID = "screen_share";
    private static final int NOTIF_ID = 4311;
    private static final long MIN_FRAME_INTERVAL_MS = 140; // ~7 кадров/с

    private MediaProjection projection;
    private VirtualDisplay virtualDisplay;
    private ImageReader imageReader;
    private HandlerThread frameThread;
    private Handler frameHandler;
    private int frameW = 720;
    private int frameH = 1280;
    private long lastFrameAt = 0;
    private volatile boolean running = false;

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) return START_NOT_STICKY;
        int resultCode = intent.getIntExtra("resultCode", Activity.RESULT_CANCELED);
        Intent data = intent.getParcelableExtra("data");
        if (data == null || resultCode != Activity.RESULT_OK) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (projection != null) return START_NOT_STICKY;

        createChannel();
        Notification n = buildNotification();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
        } else {
            startForeground(NOTIF_ID, n);
        }

        MediaProjectionManager mpm = (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        projection = mpm.getMediaProjection(resultCode, data);
        if (projection == null) {
            stopSelf();
            return START_NOT_STICKY;
        }

        frameThread = new HandlerThread("maxandra-screen-frames");
        frameThread.start();
        frameHandler = new Handler(frameThread.getLooper());

        projection.registerCallback(new MediaProjection.Callback() {
            @Override
            public void onStop() {
                stopSelf();
            }
        }, frameHandler);

        startCapture();
        return START_NOT_STICKY;
    }

    @SuppressWarnings("deprecation")
    private void startCapture() {
        DisplayMetrics dm = new DisplayMetrics();
        WindowManager wm = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
        wm.getDefaultDisplay().getRealMetrics(dm);

        int sw = Math.max(1, dm.widthPixels);
        int sh = Math.max(1, dm.heightPixels);
        float scale = 720f / Math.max(sw, sh);
        frameW = Math.max(2, Math.round(sw * scale / 2f) * 2);
        frameH = Math.max(2, Math.round(sh * scale / 2f) * 2);

        imageReader = ImageReader.newInstance(frameW, frameH, PixelFormat.RGBA_8888, 2);
        imageReader.setOnImageAvailableListener(reader -> {
            Image img = null;
            try {
                img = reader.acquireLatestImage();
                if (img == null) return;
                long now = SystemClock.uptimeMillis();
                if (now - lastFrameAt < MIN_FRAME_INTERVAL_MS) return;
                lastFrameAt = now;
                Image.Plane plane = img.getPlanes()[0];
                int pixelStride = plane.getPixelStride();
                int rowStride = plane.getRowStride();
                int rowPadding = rowStride - pixelStride * frameW;
                int paddedW = frameW + Math.max(0, rowPadding / Math.max(1, pixelStride));
                Bitmap raw = Bitmap.createBitmap(paddedW, frameH, Bitmap.Config.ARGB_8888);
                Buffer buf = plane.getBuffer();
                buf.rewind();
                raw.copyPixelsFromBuffer(buf);
                Bitmap shot = paddedW != frameW
                        ? Bitmap.createBitmap(raw, 0, 0, frameW, frameH)
                        : raw;
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                shot.compress(Bitmap.CompressFormat.JPEG, 52, out);
                byte[] bytes = out.toByteArray();
                if (shot != raw) raw.recycle();
                shot.recycle();
                String b64 = Base64.encodeToString(bytes, Base64.NO_WRAP);
                ScreenCapturePlugin.FrameSink sink = ScreenCapturePlugin.frameSink;
                if (sink != null) sink.onFrame(b64, frameW, frameH);
            } catch (Exception ignored) {
                /* пропускаем битый кадр */
            } finally {
                if (img != null) img.close();
            }
        }, frameHandler);

        virtualDisplay = projection.createVirtualDisplay(
                "MAXandraScreen",
                frameW,
                frameH,
                dm.densityDpi,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                imageReader.getSurface(),
                null,
                frameHandler);
        running = true;
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null || nm.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Демонстрация экрана", NotificationManager.IMPORTANCE_LOW);
        ch.setDescription("Идёт показ экрана в звонке");
        ch.setSound(null, null);
        ch.enableVibration(false);
        nm.createNotificationChannel(ch);
    }

    private Notification buildNotification() {
        Intent open = new Intent(this, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0;
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, flags);
        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle("MAXandra")
                .setContentText("Идёт демонстрация экрана в звонке")
                .setOngoing(true)
                .setContentIntent(pi)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .build();
    }

    @Override
    public void onDestroy() {
        running = false;
        try {
            if (virtualDisplay != null) virtualDisplay.release();
        } catch (Exception ignored) {}
        try {
            if (imageReader != null) imageReader.close();
        } catch (Exception ignored) {}
        try {
            if (projection != null) projection.stop();
        } catch (Exception ignored) {}
        if (frameThread != null) frameThread.quitSafely();
        virtualDisplay = null;
        imageReader = null;
        projection = null;
        ScreenCapturePlugin.FrameSink sink = ScreenCapturePlugin.frameSink;
        if (sink != null) sink.onStopped();
        super.onDestroy();
    }
}
