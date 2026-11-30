const Database = require('better-sqlite3');
const db = new Database('/data/maxandra.db');
const admin = db.prepare('SELECT id, username, is_admin FROM users WHERE username=?').get('admin');
console.log(admin);