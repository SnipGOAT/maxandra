// Tauri commands for MAXandra (desktop).
// Нужны только те, что дёргает src/lib/tauri-adapter.ts и App.tsx.
// Мобильные пуши в Tauri-сборке не используются: мобильный путь — Capacitor
// (src/lib/tauri-adapter.ts, ветки Capacitor), десктопные уведомления здесь
// показывает официальный tauri-plugin-notification.

use tauri::AppHandle;
use tauri_plugin_notification::NotificationExt;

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
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|e| e.to_string())?;
    Ok(id)
}

#[tauri::command]
async fn cancel_notification(notification_id: u32) -> Result<(), String> {
    // tauri-plugin-notification не умеет отменять по id — no-op.
    let _ = notification_id;
    Ok(())
}
