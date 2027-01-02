const { Pool } = require("pg");

function normalizeSql(sql) {
  let index = 0;
  return sql
    .replaceAll("COLLATE NOCASE", "")
    .replaceAll("?", () => `$${++index}`);
}

class PostgresDatabase {
  constructor(client) {
    this.client = client;
  }

  async get(sql, params = []) {
    const result = await this.client.query(normalizeSql(sql), params);
    return result.rows[0] || undefined;
  }

  async all(sql, params = []) {
    const result = await this.client.query(normalizeSql(sql), params);
    return result.rows;
  }

  async run(sql, params = []) {
    const normalized = sql.trimStart();
    const needsInsertedId = /^INSERT\s+INTO\s+(applications|clients|issued_licenses)\b/i.test(normalized);
    const query = normalizeSql(needsInsertedId && !/\bRETURNING\b/i.test(normalized) ? `${normalized} RETURNING id` : normalized);
    const result = await this.client.query(query, params);
    return {
      changes: result.rowCount,
      lastInsertRowid: result.rows[0]?.id
    };
  }

  prepare(sql) {
    return {
      get: (...params) => this.get(sql, params),
      all: (...params) => this.all(sql, params),
      run: (...params) => this.run(sql, params)
    };
  }

  async exec(sql) {
    await this.client.query(sql);
  }

  async close() {
    if (typeof this.client.end === "function") await this.client.end();
  }

  async transaction(callback) {
    const poolClient = await this.client.connect();
    const transactionDatabase = new PostgresDatabase(poolClient);
    try {
      await poolClient.query("BEGIN");
      const result = await callback(transactionDatabase);
      await poolClient.query("COMMIT");
      return result;
    } catch (error) {
      await poolClient.query("ROLLBACK");
      throw error;
    } finally {
      poolClient.release();
    }
  }
}

async function openDatabase(connectionString) {
  const pool = new Pool({
    connectionString,
    ssl: process.env.PGSSLMODE === "disable" ? false : { rejectUnauthorized: false },
    max: 1
  });
  const db = new PostgresDatabase(pool);

  await db.exec(`
    CREATE TABLE IF NOT EXISTS applications (
      id BIGSERIAL PRIMARY KEY,
      app_code TEXT UNIQUE NOT NULL,
      app_name TEXT NOT NULL,
      app_secret TEXT NOT NULL,
      description TEXT,
      is_active INTEGER DEFAULT 1,
      created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS clients (
      id BIGSERIAL PRIMARY KEY,
      client_name TEXT NOT NULL,
      pic_name TEXT,
      no_wa TEXT,
      alamat TEXT,
      created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS issued_licenses (
      id BIGSERIAL PRIMARY KEY,
      app_id BIGINT NOT NULL REFERENCES applications(id) ON DELETE RESTRICT,
      client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      machine_id TEXT NOT NULL,
      plan_type TEXT NOT NULL,
      max_devices INTEGER DEFAULT 1,
      expires_at TEXT,
      license_key TEXT UNIQUE NOT NULL,
      status TEXT DEFAULT 'ACTIVE',
      notes TEXT,
      created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS issued_licenses_app_id ON issued_licenses(app_id);
    CREATE INDEX IF NOT EXISTS issued_licenses_client_id ON issued_licenses(client_id);
    CREATE INDEX IF NOT EXISTS issued_licenses_status ON issued_licenses(status);
    CREATE INDEX IF NOT EXISTS issued_licenses_machine_id ON issued_licenses(machine_id);
  `);

  return db;
}

module.exports = { openDatabase, PostgresDatabase };
