// Tauri commands for MAXandra

use tauri::{AppHandle, Manager, Runtime, State, Window, Emitter};
use tauri_plugin_sql::{SqlExt, Transaction};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::collections::HashMap;
use std::path::PathBuf;
use std::fs;
use base64::{Engine as _, engine::general_purpose};
use reqwest::Client;
use anyhow::Result;

// ===== State =====

#[derive(Default)]
pub struct PushState {
    pub token: Mutex<Option<String>>,
    pub subscription: Mutex<Option<PushSubscription>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PushSubscription {
    pub platform: String,
    pub token: Option<String>,
    pub endpoint: Option<String>,
    pub p256dh: Option<String>,
    pub auth: Option<String>,
}

// ===== Commands =====

#[tauri::command]
async fn get_device_id(app: AppHandle) -> Result<String, String> {
    // Try to get existing device ID from store
    let store = app.store("device.json").map_err(|e| e.to_string())?;
    
    if let Some(device_id) = store.get("device_id") {
        if let Some(id) = device_id.as_str() {
            return Ok(id.to_string());
        }
    }
    
    // Generate new device ID
    let device_id = format!("dev-{}-{}", 
        uuid::Uuid::new_v4().to_string().replace("-", "").chars().take(12).collect::<String>(),
        chrono::Utc::now().timestamp_millis()
    );
    
    store.set("device_id", serde_json::Value::String(device_id.clone()));
    store.save().map_err(|e| e.to_string())?;
    
    Ok(device_id)
}

#[tauri::command]
async fn get_platform() -> String {
    std::env::consts::OS.to_string()
}

#[tauri::command]
async fn is_mobile() -> bool {
    cfg!(target_os = "android") || cfg!(target_os = "ios")
}

#[tauri::command]
async fn send_push_token(
    app: AppHandle,
    token: String,
    platform: String,
) -> Result<(), String> {
    let store = app.store("push.json").map_err(|e| e.to_string())?;
    
    let subscription = PushSubscription {
        platform,
        token: Some(token),
        endpoint: None,
        p256dh: None,
        auth: None,
    };
    
    store.set("subscription", serde_json::to_value(subscription).map_err(|e| e.to_string())?);
    store.save().map_err(|e| e.to_string())?;
    
    // Also emit to frontend
    app.emit("push-subscription-changed", subscription).map_err(|e| e.to_string())?;
    
    Ok(())
}

#[tauri::command]
async fn get_push_token(app: AppHandle) -> Result<Option<PushSubscription>, String> {
    let store = app.store("push.json").map_err(|e| e.to_string())?;
    
    if let Some(value) = store.get("subscription") {
        let subscription: PushSubscription = serde_json::from_value(value.clone())
            .map_err(|e| e.to_string())?;
        Ok(Some(subscription))
    } else {
        Ok(None)
    }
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
    let local_notifications = app.local_notifications();
    
    let id = notification_id.unwrap_or_else(|| {
        use std::sync::atomic::{AtomicU32, Ordering};
        static COUNTER: AtomicU32 = AtomicU32::new(1);
        COUNTER.fetch_add(1, Ordering::Relaxed)
    });
    
    let mut notification = tauri_plugin_local_notifications::Notification {
        id,
        title,
        body,
        ..Default::default()
    };
    
    if let Some(channel) = channel_id {
        notification.channel_id = Some(channel);
    }
    
    if let Some(sound_name) = sound {
        notification.sound = Some(sound_name);
    }
    
    if let Some(extra_data) = extra {
        notification.extra = Some(extra_data);
    }
    
    if let Some(ongoing_val) = ongoing {
        notification.ongoing = Some(ongoing_val);
    }
    
    if let Some(auto_cancel_val) = auto_cancel {
        notification.auto_cancel = Some(auto_cancel_val);
    }
    
    local_notifications.schedule(&[notification]).await.map_err(|e| e.to_string())?;
    
    Ok(id)
}

#[tauri::command]
async fn cancel_notification(app: AppHandle, notification_id: u32) -> Result<(), String> {
    let local_notifications = app.local_notifications();
    local_notifications.cancel(&[notification_id]).await.map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
async fn create_notification_channel(
    app: AppHandle,
    channel_id: String,
    name: String,
    description: String,
    importance: Option<u32>,
    sound: Option<String>,
    vibration: Option<bool>,
    visibility: Option<u32>,
) -> Result<(), String> {
    let local_notifications = app.local_notifications();
    
    let mut channel = tauri_plugin_local_notifications::Channel {
        id: channel_id,
        name,
        description,
        importance: importance.unwrap_or(5),
        visibility: visibility.unwrap_or(1),
        vibration: vibration.unwrap_or(false),
        ..Default::default()
    };
    
    if let Some(sound_name) = sound {
        channel.sound = Some(sound_name);
    }
    
    local_notifications.create_channel(&channel).await.map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
async fn get_database_path(app: AppHandle) -> Result<String, String> {
    let path = app.path().app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("maxandra.db");
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
async fn execute_sql(
    app: AppHandle,
    sql: String,
    params: Option<Vec<serde_json::Value>>,
) -> Result<serde_json::Value, String> {
    let sql_plugin = app.sql(tauri_plugin_sql::Database::new("sqlite:maxandra.db"));
    
    let mut tx = sql_plugin.begin_transaction().await.map_err(|e| e.to_string())?;
    
    let result = if let Some(params) = params {
        tx.execute(&sql, params).await.map_err(|e| e.to_string())?
    } else {
        tx.execute(&sql, ()).await.map_err(|e| e.to_string())?
    };
    
    tx.commit().await.map_err(|e| e.to_string())?;
    
    Ok(serde_json::json!({"rows_affected": result}))
}

#[tauri::command]
async fn download_file(
    app: AppHandle,
    url: String,
    file_name: String,
    mime_type: String,
) -> Result<String, String> {
    let client = Client::new();
    let response = client.get(&url)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    
    if !response.status().is_success() {
        return Err(format!("Download failed: {}", response.status()));
    }
    
    let bytes = response.bytes().await.map_err(|e| e.to_string())?;
    
    // Save to app data directory
    let data_dir = app.path().app_local_data_dir()
        .map_err(|e| e.to_string())?;
    let downloads_dir = data_dir.join("downloads");
    fs::create_dir_all(&downloads_dir).map_err(|e| e.to_string())?;
    
    let file_path = downloads_dir.join(&file_name);
    fs::write(&file_path, &bytes).map_err(|e| e.to_string())?;
    
    Ok(file_path.to_string_lossy().to_string())
}

#[tauri::command]
async fn get_file_path(app: AppHandle, file_name: String) -> Result<String, String> {
    let data_dir = app.path().app_local_data_dir()
        .map_err(|e| e.to_string())?;
    let file_path = data_dir.join("downloads").join(file_name);
    
    if file_path.exists() {
        Ok(file_path.to_string_lossy().to_string())
    } else {
        Err("File not found".to_string())
    }
}

#[tauri::command]
async fn check_permissions(app: AppHandle) -> Result<serde_json::Value, String> {
    let local_notifications = app.local_notifications();
    let perm = local_notifications.check_permissions().await.map_err(|e| e.to_string())?;
    Ok(serde_json::to_value(perm).map_err(|e| e.to_string())?)
}

#[tauri::command]
async fn request_permissions(app: AppHandle) -> Result<serde_json::Value, String> {
    let local_notifications = app.local_notifications();
    let perm = local_notifications.request_permissions().await.map_err(|e| e.to_string())?;
    Ok(serde_json::to_value(perm).map_err(|e| e.to_string())?)
}

#[tauri::command]
async fn get_app_version(app: AppHandle) -> Result<String, String> {
    let version = app.package_info().version.to_string();
    Ok(version)
}

#[tauri::command]
async fn open_external_url(url: String) -> Result<(), String> {
    tauri_plugin_opener::open_url(&url, None::<&str>).map_err(|e| e.to_string())?;
    Ok(())
}

// ===== Web Push support for desktop/web =====

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WebPushSubscription {
    pub endpoint: String,
    pub keys: WebPushKeys,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WebPushKeys {
    pub p256dh: String,
    pub auth: String,
}

#[tauri::command]
async fn register_web_push(
    app: AppHandle,
    subscription: WebPushSubscription,
) -> Result<(), String> {
    let store = app.store("web_push.json").map_err(|e| e.to_string())?;
    store.set("subscription", serde_json::to_value(subscription).map_err(|e| e.to_string())?);
    store.save().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
async fn get_web_push_subscription(app: AppHandle) -> Result<Option<WebPushSubscription>, String> {
    let store = app.store("web_push.json").map_err(|e| e.to_string())?;
    if let Some(value) = store.get("subscription") {
        let sub: WebPushSubscription = serde_json::from_value(value.clone()).map_err(|e| e.to_string())?;
        Ok(Some(sub))
    } else {
        Ok(None)
    }
}