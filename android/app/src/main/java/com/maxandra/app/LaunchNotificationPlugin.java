package com.maxandra.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.util.Iterator;

/**
 * Отдаёт JS данные уведомления, по которому пользователь запустил приложение
 * с нуля (cold start). Штатные плагины Capacitor обрабатывают только onNewIntent
 * уже запущенной Activity, поэтому стартовый intent разбирается в MainActivity.
 */
@CapacitorPlugin(name = "LaunchNotification")
public class LaunchNotificationPlugin extends Plugin {

    @PluginMethod
    public void consume(PluginCall call) {
        JSONObject data = MainActivity.consumeLaunchNotification();
        if (data == null) {
            call.resolve(new JSObject());
            return;
        }
        JSObject ret = new JSObject();
        Iterator<String> keys = data.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            ret.put(key, data.optString(key));
        }
        call.resolve(ret);
    }
}
