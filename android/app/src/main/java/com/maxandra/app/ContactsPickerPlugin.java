package com.maxandra.app;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.ContactsContract;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * Контакты телефонной книги:
 * - pickContact — выбор одного контакта через системный пикер (без разрешения);
 * - listContacts — чтение всей телефонной книги (READ_CONTACTS запрашивается
 *   штатным механизмом Capacitor) для автопоиска друзей в MAXandra.
 */
@CapacitorPlugin(
    name = "ContactsPicker",
    permissions = {
        @Permission(alias = "contacts", strings = { Manifest.permission.READ_CONTACTS })
    }
)
public class ContactsPickerPlugin extends Plugin {

    @PluginMethod
    public void pickContact(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_PICK, ContactsContract.CommonDataKinds.Phone.CONTENT_URI);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        /* На MIUI без явного пакета вылезает лишний выбор «Контакты / Проводник» —
           выбираем приложение контактов, если оно умеет ACTION_PICK по телефонам. */
        try {
            java.util.List<android.content.pm.ResolveInfo> list = getContext().getPackageManager()
                    .queryIntentActivities(intent, 0);
            for (android.content.pm.ResolveInfo ri : list) {
                String pkg = ri.activityInfo != null ? ri.activityInfo.packageName : "";
                if (pkg != null && pkg.contains("contacts")) {
                    intent.setPackage(pkg);
                    break;
                }
            }
        } catch (Exception ignored) { /* останется системный выбор */ }
        try {
            startActivityForResult(call, intent, "pickContactResult");
        } catch (Exception e) {
            call.resolve(new JSObject());
        }
    }

    @ActivityCallback
    private void pickContactResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject ret = new JSObject();
        Intent data = result.getData();
        if (result.getResultCode() == Activity.RESULT_OK && data != null && data.getData() != null) {
            Uri uri = data.getData();
            String name = "";
            String phone = "";
            try (Cursor c = getContext().getContentResolver().query(
                    uri,
                    new String[]{ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, ContactsContract.CommonDataKinds.Phone.NUMBER},
                    null, null, null)) {
                if (c != null && c.moveToFirst()) {
                    name = c.getString(0) == null ? "" : c.getString(0);
                    phone = c.getString(1) == null ? "" : c.getString(1);
                }
            } catch (Exception ignored) { /* нет доступа к выбранному контакту */ }
            ret.put("name", name);
            ret.put("phone", phone);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void listContacts(PluginCall call) {
        if (getPermissionState("contacts") != PermissionState.GRANTED) {
            requestPermissionForAlias("contacts", call, "contactsPermissionCallback");
            return;
        }
        readAllContacts(call);
    }

    @PermissionCallback
    private void contactsPermissionCallback(PluginCall call) {
        if (getPermissionState("contacts") == PermissionState.GRANTED) {
            readAllContacts(call);
        } else {
            call.reject("Доступ к контактам запрещён");
        }
    }

    private void readAllContacts(PluginCall call) {
        JSArray contacts = new JSArray();
        Cursor c = null;
        try {
            c = getContext().getContentResolver().query(
                    ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                    new String[]{
                            ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                            ContactsContract.CommonDataKinds.Phone.NUMBER
                    },
                    null, null,
                    ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " COLLATE NOCASE ASC");
            int guard = 0;
            while (c != null && c.moveToNext() && guard < 4000 && contacts.length() < 2000) {
                guard++;
                String name = c.getString(0) == null ? "" : c.getString(0);
                String phone = c.getString(1) == null ? "" : c.getString(1);
                if (name.trim().isEmpty() || phone.trim().isEmpty()) continue;
                JSObject item = new JSObject();
                item.put("name", name);
                item.put("phone", phone);
                contacts.put(item);
            }
        } catch (Exception e) {
            call.reject("Не удалось прочитать контакты", e);
            return;
        } finally {
            if (c != null) {
                try { c.close(); } catch (Exception ignored) { /* noop */ }
            }
        }
        JSObject ret = new JSObject();
        ret.put("contacts", contacts);
        call.resolve(ret);
    }
}
