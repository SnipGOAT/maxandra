// File operations for Tauri v2

use tauri::{AppHandle, Manager, Emitter};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::fs;
use reqwest::Client;
use anyhow::Result;
use base64::{Engine as _, engine::general_purpose};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadProgress {
    pub url: String,
    pub file_name: String,
    pub downloaded: u64,
    pub total: u64,
    pub percentage: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileInfo {
    pub name: String,
    pub path: String,
    pub size: u64,
    pub mime_type: String,
    pub created_at: u64,
}

pub async fn download_file(
    app: &AppHandle,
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
    
    let total_size = response.content_length().unwrap_or(0);
    let mut downloaded: u64 = 0;
    
    let data_dir = app.path().app_local_data_dir()
        .map_err(|e| e.to_string())?;
    let downloads_dir = data_dir.join("downloads");
    fs::create_dir_all(&downloads_dir).map_err(|e| e.to_string())?;
    
    let file_path = downloads_dir.join(&file_name);
    let mut file = fs::File::create(&file_path).map_err(|e| e.to_string())?;
    
    let mut stream = response.bytes_stream();
    use futures_util::StreamExt;
    
    while let Some(chunk_result) = stream.next().await {
        let chunk = chunk_result.map_err(|e| e.to_string())?;
        use std::io::Write;
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        
        downloaded += chunk.len() as u64;
        
        if total_size > 0 {
            let progress = DownloadProgress {
                url: url.clone(),
                file_name: file_name.clone(),
                downloaded,
                total: total_size,
                percentage: (downloaded as f32 / total_size as f32) * 100.0,
            };
            app.emit("download-progress", progress).map_err(|e| e.to_string())?;
        }
    }
    
    file.flush().map_err(|e| e.to_string())?;
    
    Ok(file_path.to_string_lossy().to_string())
}

pub async fn get_file_path(app: &AppHandle, file_name: String) -> Result<String, String> {
    let data_dir = app.path().app_local_data_dir()
        .map_err(|e| e.to_string())?;
    let file_path = data_dir.join("downloads").join(file_name);
    
    if file_path.exists() {
        Ok(file_path.to_string_lossy().to_string())
    } else {
        Err("File not found".to_string())
    }
}

pub async fn get_file_info(app: &AppHandle, file_name: String) -> Result<FileInfo, String> {
    let data_dir = app.path().app_local_data_dir()
        .map_err(|e| e.to_string())?;
    let file_path = data_dir.join("downloads").join(&file_name);
    
    if !file_path.exists() {
        return Err("File not found".to_string());
    }
    
    let metadata = fs::metadata(&file_path).map_err(|e| e.to_string())?;
    
    // Guess MIME type from extension
    let mime_type = mime_guess::from_path(&file_path)
        .first_or_octet_stream()
        .to_string();
    
    Ok(FileInfo {
        name: file_name,
        path: file_path.to_string_lossy().to_string(),
        size: metadata.len(),
        mime_type,
        created_at: metadata.created()
            .map(|t| t.duration_since(std::time::UNIX_EPOCH).unwrap().as_secs())
            .unwrap_or(0),
    })
}

pub async fn list_downloads(app: &AppHandle) -> Result<Vec<FileInfo>, String> {
    let data_dir = app.path().app_local_data_dir()
        .map_err(|e| e.to_string())?;
    let downloads_dir = data_dir.join("downloads");
    
    if !downloads_dir.exists() {
        return Ok(vec![]);
    }
    
    let mut files = Vec::new();
    let entries = fs::read_dir(&downloads_dir).map_err(|e| e.to_string())?;
    
    for entry in entries {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        
        if path.is_file() {
            let metadata = fs::metadata(&path).map_err(|e| e.to_string())?;
            let mime_type = mime_guess::from_path(&path)
                .first_or_octet_stream()
                .to_string();
            
            files.push(FileInfo {
                name: entry.file_name().to_string_lossy().to_string(),
                path: path.to_string_lossy().to_string(),
                size: metadata.len(),
                mime_type,
                created_at: metadata.created()
                    .map(|t| t.duration_since(std::time::UNIX_EPOCH).unwrap().as_secs())
                    .unwrap_or(0),
            });
        }
    }
    
    // Sort by creation date (newest first)
    files.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    
    Ok(files)
}

pub async fn delete_file(app: &AppHandle, file_name: String) -> Result<(), String> {
    let data_dir = app.path().app_local_data_dir()
        .map_err(|e| e.to_string())?;
    let file_path = data_dir.join("downloads").join(file_name);
    
    if file_path.exists() {
        fs::remove_file(&file_path).map_err(|e| e.to_string())?;
    }
    
    Ok(())
}

pub async fn save_base64_file(
    app: &AppHandle,
    file_name: String,
    base64_data: String,
    mime_type: String,
) -> Result<String, String> {
    let data_dir = app.path().app_local_data_dir()
        .map_err(|e| e.to_string())?;
    let downloads_dir = data_dir.join("downloads");
    fs::create_dir_all(&downloads_dir).map_err(|e| e.to_string())?;
    
    let file_path = downloads_dir.join(&file_name);
    
    // Decode base64
    let bytes = general_purpose::STANDARD.decode(&base64_data)
        .map_err(|e| format!("Invalid base64: {}", e))?;
    
    fs::write(&file_path, &bytes).map_err(|e| e.to_string())?;
    
    Ok(file_path.to_string_lossy().to_string())
}

pub async fn read_file_base64(app: &AppHandle, file_name: String) -> Result<String, String> {
    let data_dir = app.path().app_local_data_dir()
        .map_err(|e| e.to_string())?;
    let file_path = data_dir.join("downloads").join(file_name);
    
    if !file_path.exists() {
        return Err("File not found".to_string());
    }
    
    let bytes = fs::read(&file_path).map_err(|e| e.to_string())?;
    let base64 = general_purpose::STANDARD.encode(&bytes);
    
    Ok(base64)
}

pub async fn copy_file_to_downloads(
    app: &AppHandle,
    source_path: String,
    file_name: String,
) -> Result<String, String> {
    let data_dir = app.path().app_local_data_dir()
        .map_err(|e| e.to_string())?;
    let downloads_dir = data_dir.join("downloads");
    fs::create_dir_all(&downloads_dir).map_err(|e| e.to_string())?;
    
    let dest_path = downloads_dir.join(&file_name);
    fs::copy(&source_path, &dest_path).map_err(|e| e.to_string())?;
    
    Ok(dest_path.to_string_lossy().to_string())
}