// Push notifications handling for Tauri v2

use tauri::{AppHandle, Manager, Emitter};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PushMessage {
    pub title: String,
    pub body: String,
    pub chat_id: Option<String>,
    pub message_id: Option<String>,
    pub sender_id: Option<String>,
    pub sender_name: Option<String>,
    pub icon: Option<String>,
    pub badge: Option<String>,
    pub tag: Option<String>,
    pub require_interaction: Option<bool>,
    pub silent: Option<bool>,
    pub data: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PushToken {
    pub token: String,
    pub platform: String,
}

pub async fn initialize_push(app: &AppHandle) -> Result<(), String> {
    #[cfg(mobile)]
    {
        let push = app.push();
        
        // Listen for token
        push.on_token(|token| {
            println!("Push token received: {}", token);
            let _ = app.emit("push-token", PushToken {
                token: token.clone(),
                platform: std::env::consts::OS.to_string(),
            });
        });
        
        // Listen for messages
        push.on_message(|message| {
            println!("Push message received: {:?}", message);
            let _ = app.emit("push-message", message);
        });
        
        // Request permission
        push.request_permission().ok();
    }
    
    Ok(())
}

pub async fn send_push_token_to_server(
    app: &AppHandle,
    token: String,
    platform: String,
) -> Result<(), String> {
    // Store token locally
    let store = app.store("push.json").map_err(|e| e.to_string())?;
    
    let subscription = serde_json::json!({
        "platform": platform,
        "token": token,
    });
    
    store.set("subscription", subscription);
    store.save().map_err(|e| e.to_string())?;
    
    // Emit to frontend
    app.emit("push-subscription-changed", subscription).map_err(|e| e.to_string())?;
    
    Ok(())
}

pub async fn get_push_token(app: &AppHandle) -> Result<Option<serde_json::Value>, String> {
    let store = app.store("push.json").map_err(|e| e.to_string())?;
    Ok(store.get("subscription"))
}

pub async fn unregister_push(app: &AppHandle) -> Result<(), String> {
    let store = app.store("push.json").map_err(|e| e.to_string())?;
    store.delete("subscription");
    store.save().map_err(|e| e.to_string())?;
    app.emit("push-subscription-changed", serde_json::json!(null)).map_err(|e| e.to_string())?;
    Ok(())
}