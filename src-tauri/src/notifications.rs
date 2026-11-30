// Local notifications handling for Tauri v2

use tauri::{AppHandle, Manager, Emitter};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotificationData {
    pub title: String,
    pub body: String,
    pub notification_id: Option<u32>,
    pub channel_id: Option<String>,
    pub sound: Option<String>,
    pub extra: Option<serde_json::Value>,
    pub ongoing: Option<bool>,
    pub auto_cancel: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChannelConfig {
    pub id: String,
    pub name: String,
    pub description: String,
    pub importance: Option<u32>,
    pub sound: Option<String>,
    pub vibration: Option<bool>,
    pub visibility: Option<u32>,
}

lazy_static::lazy_static! {
    static ref NOTIFICATION_CHANNELS: Mutex<HashMap<String, bool>> = Mutex::new(HashMap::new());
    static ref NOTIFICATION_ID_COUNTER: Mutex<u32> = Mutex::new(1);
}

pub async fn initialize_notifications(app: &AppHandle) -> Result<(), String> {
    #[cfg(mobile)]
    {
        let local_notifications = app.local_notifications();
        
        // Request permission
        local_notifications.request_permissions().await.map_err(|e| e.to_string())?;
        
        // Create default channels
        create_default_channels(app).await?;
    }
    
    Ok(())
}

async fn create_default_channels(app: &AppHandle) -> Result<(), String> {
    let local_notifications = app.local_notifications();
    
    // Messages channel
    let messages_channel = tauri_plugin_local_notifications::Channel {
        id: "messages".to_string(),
        name: "Сообщения".to_string(),
        description: "Уведомления о новых сообщениях".to_string(),
        importance: 5,
        visibility: 1,
        vibration: true,
        sound: Some("notification_sound.mp3".to_string()),
        ..Default::default()
    };
    
    local_notifications.create_channel(&messages_channel).await.map_err(|e| e.to_string())?;
    
    // Calls channel
    let calls_channel = tauri_plugin_local_notifications::Channel {
        id: "calls".to_string(),
        name: "Звонки".to_string(),
        description: "Входящие звонки".to_string(),
        importance: 5,
        visibility: 1,
        vibration: true,
        sound: Some("default".to_string()),
        ..Default::default()
    };
    
    local_notifications.create_channel(&calls_channel).await.map_err(|e| e.to_string())?;
    
    // Update channel cache
    let mut channels = NOTIFICATION_CHANNELS.lock().unwrap();
    channels.insert("messages".to_string(), true);
    channels.insert("calls".to_string(), true);
    
    Ok(())
}

pub async fn show_notification(app: &AppHandle, data: NotificationData) -> Result<u32, String> {
    let local_notifications = app.local_notifications();
    
    let notification_id = data.notification_id.unwrap_or_else(|| {
        let mut counter = NOTIFICATION_ID_COUNTER.lock().unwrap();
        let id = *counter;
        *counter = counter.wrapping_add(1);
        if *counter == 0 { *counter = 1; }
        id
    });
    
    let mut notification = tauri_plugin_local_notifications::Notification {
        id: notification_id,
        title: data.title,
        body: data.body,
        ..Default::default()
    };
    
    if let Some(channel) = data.channel_id {
        notification.channel_id = Some(channel);
    }
    
    if let Some(sound) = data.sound {
        notification.sound = Some(sound);
    }
    
    if let Some(extra) = data.extra {
        notification.extra = Some(extra);
    }
    
    if let Some(ongoing) = data.ongoing {
        notification.ongoing = Some(ongoing);
    }
    
    if let Some(auto_cancel) = data.auto_cancel {
        notification.auto_cancel = Some(auto_cancel);
    }
    
    local_notifications.schedule(&[notification]).await.map_err(|e| e.to_string())?;
    
    Ok(notification_id)
}

pub async fn cancel_notification(app: &AppHandle, notification_id: u32) -> Result<(), String> {
    let local_notifications = app.local_notifications();
    local_notifications.cancel(&[notification_id]).await.map_err(|e| e.to_string())?;
    Ok(())
}

pub async fn cancel_all_notifications(app: &AppHandle) -> Result<(), String> {
    let local_notifications = app.local_notifications();
    local_notifications.cancel_all().await.map_err(|e| e.to_string())?;
    Ok(())
}

pub async fn create_channel(app: &AppHandle, config: ChannelConfig) -> Result<(), String> {
    let local_notifications = app.local_notifications();
    
    let channel = tauri_plugin_local_notifications::Channel {
        id: config.id,
        name: config.name,
        description: config.description,
        importance: config.importance.unwrap_or(5),
        visibility: config.visibility.unwrap_or(1),
        vibration: config.vibration.unwrap_or(false),
        sound: config.sound,
        ..Default::default()
    };
    
    local_notifications.create_channel(&channel).await.map_err(|e| e.to_string())?;
    
    // Update cache
    let mut channels = NOTIFICATION_CHANNELS.lock().unwrap();
    channels.insert(config.id, true);
    
    Ok(())
}

pub async fn check_permissions(app: &AppHandle) -> Result<serde_json::Value, String> {
    let local_notifications = app.local_notifications();
    let perm = local_notifications.check_permissions().await.map_err(|e| e.to_string())?;
    Ok(serde_json::to_value(perm).map_err(|e| e.to_string())?)
}

pub async fn request_permissions(app: &AppHandle) -> Result<serde_json::Value, String> {
    let local_notifications = app.local_notifications();
    let perm = local_notifications.request_permissions().await.map_err(|e| e.to_string())?;
    Ok(serde_json::to_value(perm).map_err(|e| e.to_string())?)
}