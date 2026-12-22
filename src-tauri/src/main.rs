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
async fn show_local_notification(
    app: AppHandle,
    title: String,
    body: String,
    notification_id: Option<u32>,
) -> Result<u32, String> {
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
        .plugin(tauri_plugin_notification::init())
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
            show_local_notification,
            cancel_notification,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
