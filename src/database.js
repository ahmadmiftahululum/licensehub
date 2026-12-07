const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");

function openDatabase(databasePath) {
  const resolvedPath = path.resolve(databasePath);
  fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  const db = new Database(resolvedPath);
  db.pragma("foreign_keys = ON");
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      app_code TEXT UNIQUE NOT NULL,
      app_name TEXT NOT NULL,
      app_secret TEXT NOT NULL,
      description TEXT,
      is_active INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS clients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_name TEXT NOT NULL,
      pic_name TEXT,
      no_wa TEXT,
      alamat TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS issued_licenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      app_id INTEGER NOT NULL,
      client_id INTEGER NOT NULL,
      machine_id TEXT NOT NULL,
      plan_type TEXT NOT NULL,
      max_devices INTEGER DEFAULT 1,
      expires_at TEXT,
      license_key TEXT UNIQUE NOT NULL,
      status TEXT DEFAULT 'ACTIVE',
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (app_id) REFERENCES applications(id) ON DELETE RESTRICT,
      FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS issued_licenses_app_id ON issued_licenses(app_id);
    CREATE INDEX IF NOT EXISTS issued_licenses_client_id ON issued_licenses(client_id);
    CREATE INDEX IF NOT EXISTS issued_licenses_status ON issued_licenses(status);
    CREATE INDEX IF NOT EXISTS issued_licenses_machine_id ON issued_licenses(machine_id);
  `);
  return db;
}

module.exports = { openDatabase };
