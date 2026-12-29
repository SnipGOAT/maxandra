package com.maxandra.app;

import android.content.res.Configuration;
import android.util.DisplayMetrics;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Системные параметры устройства: масштаб шрифта ОС для автоадаптации интерфейса. */
@CapacitorPlugin(name = "SystemInfo")
public class SystemInfoPlugin extends Plugin {
    @PluginMethod
    public void getInfo(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            Configuration cfg = getContext().getResources().getConfiguration();
            DisplayMetrics dm = getContext().getResources().getDisplayMetrics();
            float scale = cfg.fontScale > 0 ? cfg.fontScale : 1f;
            ret.put("fontScale", (double) scale);
            ret.put("density", (double) dm.density);
            ret.put("widthDp", cfg.screenWidthDp);
            ret.put("heightDp", cfg.screenHeightDp);
        } catch (Exception e) {
            ret.put("fontScale", 1.0);
        }
        call.resolve(ret);
    }
}
