// Database operations for Tauri v2

use tauri::{AppHandle, Manager, State};
use tauri_plugin_sql::{SqlExt, Transaction};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use anyhow::Result;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QueryResult {
    pub rows: Vec<Value>,
    pub rows_affected: u64,
    pub last_insert_id: Option<i64>,
}

pub async fn get_database_path(app: &AppHandle) -> Result<String, String> {
    let path = app.path().app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("maxandra.db");
    Ok(path.to_string_lossy().to_string())
}

pub async fn execute_query(
    app: &AppHandle,
    sql: &str,
    params: Option<Vec<Value>>,
) -> Result<QueryResult, String> {
    let sql_plugin = app.sql(tauri_plugin_sql::Database::new("sqlite:maxandra.db"));
    
    let mut tx = sql_plugin.begin_transaction().await.map_err(|e| e.to_string())?;
    
    let result = if let Some(params) = params {
        tx.execute(sql, params).await.map_err(|e| e.to_string())?
    } else {
        tx.execute(sql, ()).await.map_err(|e| e.to_string())?
    };
    
    tx.commit().await.map_err(|e| e.to_string())?;
    
    Ok(QueryResult {
        rows: vec![],
        rows_affected: result,
        last_insert_id: None,
    })
}

pub async fn select_query(
    app: &AppHandle,
    sql: &str,
    params: Option<Vec<Value>>,
) -> Result<Vec<Value>, String> {
    let sql_plugin = app.sql(tauri_plugin_sql::Database::new("sqlite:maxandra.db"));
    
    let rows = if let Some(params) = params {
        sql_plugin.select(sql, params).await.map_err(|e| e.to_string())?
    } else {
        sql_plugin.select(sql, ()).await.map_err(|e| e.to_string())?
    };
    
    Ok(rows)
}

pub async fn select_one(
    app: &AppHandle,
    sql: &str,
    params: Option<Vec<Value>>,
) -> Result<Option<Value>, String> {
    let sql_plugin = app.sql(tauri_plugin_sql::Database::new("sqlite:maxandra.db"));
    
    let row = if let Some(params) = params {
        sql_plugin.select_one(sql, params).await.map_err(|e| e.to_string())?
    } else {
        sql_plugin.select_one(sql, ()).await.map_err(|e| e.to_string())?
    };
    
    Ok(row)
}

pub async fn insert_and_get_id(
    app: &AppHandle,
    sql: &str,
    params: Vec<Value>,
) -> Result<i64, String> {
    let sql_plugin = app.sql(tauri_plugin_sql::Database::new("sqlite:maxandra.db"));
    
    let mut tx = sql_plugin.begin_transaction().await.map_err(|e| e.to_string())?;
    
    let result = tx.execute(sql, params).await.map_err(|e| e.to_string())?;
    
    // For SQLite, we need to get the last insert ID
    let id: i64 = tx.select_one("SELECT last_insert_rowid()", ()).await
        .map_err(|e| e.to_string())?
        .and_then(|v| v.get(0).and_then(|v| v.as_i64()))
        .unwrap_or(0);
    
    tx.commit().await.map_err(|e| e.to_string())?;
    
    Ok(id)
}

pub async fn transaction<F, R>(
    app: &AppHandle,
    f: F,
) -> Result<R, String>
where
    F: FnOnce(&mut Transaction) -> Result<R, String>,
{
    let sql_plugin = app.sql(tauri_plugin_sql::Database::new("sqlite:maxandra.db"));
    
    let mut tx = sql_plugin.begin_transaction().await.map_err(|e| e.to_string())?;
    
    let result = f(&mut tx)?;
    
    tx.commit().await.map_err(|e| e.to_string())?;
    
    Ok(result)
}