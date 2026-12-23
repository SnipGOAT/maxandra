package com.maxandra.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.media.projection.MediaProjectionManager;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Захват экрана телефона через MediaProjection (в WebView нет getDisplayMedia).
 * Кадры уходят в JS событием "frame" (JPEG base64), JS рисует их в canvas и
 * отдаёт canvas.captureStream() в WebRTC как видеодорожку.
 */
@CapacitorPlugin(name = "ScreenCapture")
public class ScreenCapturePlugin extends Plugin {

    public interface FrameSink {
        void onFrame(String jpgBase64, int w, int h);
        void onStopped();
    }

    public static volatile FrameSink frameSink;

    @Override
    public void load() {
        frameSink = new FrameSink() {
            @Override
            public void onFrame(String jpgBase64, int w, int h) {
                JSObject data = new JSObject();
                data.put("jpg", jpgBase64);
                data.put("w", w);
                data.put("h", h);
                Activity activity = getActivity();
                if (activity != null) activity.runOnUiThread(() -> notifyListeners("frame", data));
            }
            @Override
            public void onStopped() {
                Activity activity = getActivity();
                if (activity != null) activity.runOnUiThread(() -> notifyListeners("stopped", new JSObject()));
            }
        };
    }

    @Override
    protected void handleOnDestroy() {
        frameSink = null;
    }

    @PluginMethod
    public void isSupported(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("supported", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void start(PluginCall call) {
        Context ctx = getContext();
        MediaProjectionManager mpm = (MediaProjectionManager) ctx.getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        if (mpm == null) {
            call.reject("no projection manager");
            return;
        }
        try {
            startActivityForResult(call, mpm.createScreenCaptureIntent(), "startResult");
        } catch (Exception e) {
            call.reject("capture intent failed: " + e.getMessage());
        }
    }

    @ActivityCallback
    private void startResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            JSObject ret = new JSObject();
            ret.put("started", false);
            ret.put("cancelled", true);
            call.resolve(ret);
            return;
        }
        Context ctx = getContext();
        Intent svc = new Intent(ctx, ScreenCaptureService.class);
        svc.putExtra("resultCode", result.getResultCode());
        svc.putExtra("data", result.getData());
        try {
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
                ctx.startForegroundService(svc);
            } else {
                ctx.startService(svc);
            }
            JSObject ret = new JSObject();
            ret.put("started", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("service start failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        Context ctx = getContext();
        ctx.stopService(new Intent(ctx, ScreenCaptureService.class));
        call.resolve();
    }
}
