#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]
#![cfg_attr(
    all(not(debug_assertions), target_os = "macos"),
    windows_subsystem = "macos"
)]
#![cfg_attr(
    all(not(debug_assertions), target_os = "ios"),
    windows_subsystem = "ios"
)]
#![cfg_attr(
    all(not(debug_assertions), target_os = "android"),
    windows_subsystem = "android"
)]

use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime, Manager, AppHandle,
};
use tauri_plugin_push::PushExt;
use tauri_plugin_local_notifications::LocalNotificationsExt;
use tauri_plugin_sql::SqlExt;
use tauri_plugin_store::StoreExt;
use tauri_plugin_deep_link::DeepLinkExt;

mod commands;
mod push;
mod notifications;
mod database;
mod file_ops;

fn main() {
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_clipboard::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_sql::Builder::new()
            .add_migration("sqlite:maxandra.db", tauri_plugin_sql::Migration {
                version: 1,
                description: "create_initial_tables",
                sql: include_str!("../migrations/001_initial.sql"),
                kind: tauri_plugin_sql::MigrationKind::Up,
            })
            .build())
        .setup(|app| {
            // Initialize push notifications
            #[cfg(mobile)]
            {
                let push = app.push();
                push.on_token(|token| {
                    println!("Push token received: {}", token);
                    // Send token to frontend
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.emit("push-token", token);
                    }
                });
                push.on_message(|message| {
                    println!("Push message received: {:?}", message);
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.emit("push-message", message);
                    }
                });
                
                // Request permission
                push.request_permission().ok();
            }
            
            // Initialize local notifications
            #[cfg(mobile)]
            {
                let local_notifications = app.local_notifications();
                local_notifications.request_permission().ok();
            }

            // Show main window after initialization
            if let Some(window) = app.get_webview_window("main") {
                window.show().ok();
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_device_id,
            commands::send_push_token,
            commands::get_push_token,
            commands::show_local_notification,
            commands::cancel_notification,
            commands::create_notification_channel,
            commands::get_database_path,
            commands::execute_sql,
            commands::download_file,
            commands::get_file_path,
            commands::check_permissions,
            commands::request_permissions,
            commands::get_app_version,
            commands::open_external_url,
        ]);

    builder
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
