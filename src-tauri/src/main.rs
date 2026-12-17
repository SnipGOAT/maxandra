#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;

// Команды лежат в корне крейта специально: #[tauri::command] генерирует
// приватные макросы __cmd__*, и generate_handler! из другого модуля
// не может их импортировать (E0603), даже если модуль pub.

#[tauri::command]
async fn is_mobile() -> bool {
    cfg!(target_os = "android") || cfg!(target_os = "ios")
}

#[tauri::command]
async fn get_platform() -> String {
    std::env::consts::OS.to_string()
}

#[tauri::command]
async fn check_permissions() -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({ "granted": true }))
}

#[tauri::command]
async fn request_permissions() -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({ "granted": true }))
}

#[tauri::command]
async fn create_notification_channel(
    channel_id: String,
    name: String,
    description: String,
    importance: Option<u32>,
    sound: Option<String>,
) -> Result<(), String> {
    // На десктопе каналов уведомлений нет (это Android-понятие) — no-op.
    let _ = (channel_id, name, description, importance, sound);
    Ok(())
}

#[tauri::command]
async fn show_local_notification(
    app: AppHandle,
    title: String,
    body: String,
    notification_id: Option<u32>,
    channel_id: Option<String>,
    sound: Option<String>,
    extra: Option<serde_json::Value>,
    ongoing: Option<bool>,
    auto_cancel: Option<bool>,
) -> Result<u32, String> {
    let _ = (channel_id, sound, extra, ongoing, auto_cancel);
    let id = notification_id.unwrap_or(1);
    let native_id = i32::try_from(id).unwrap_or(1);
    app.notification()
        .builder()
        .id(native_id)
        .title(title)
        .body(body)
        .show()
        .map_err(|e| e.to_string())?;
    Ok(id)
}

#[tauri::command]
async fn cancel_notification(app: AppHandle, notification_id: u32) -> Result<(), String> {
    /* Закрывает активное уведомление на поддерживаемых ОС (Linux/BSD);
       на Windows/macOS notify-rust не умеет убирать уже показанный тост. */
    if let Ok(id) = i32::try_from(notification_id) {
        app.notification()
            .remove_active(vec![id])
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_sql::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                window.show().ok();
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            is_mobile,
            get_platform,
            check_permissions,
            request_permissions,
            create_notification_channel,
            show_local_notification,
            cancel_notification,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
