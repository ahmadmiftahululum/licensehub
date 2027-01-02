require("dotenv").config();

const Database = require("better-sqlite3");
const { Pool } = require("pg");
const { openDatabase } = require("../src/database");

const sqlitePath = process.env.SQLITE_PATH || "./central_licenses.db";
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) throw new Error("DATABASE_URL wajib diisi.");

const sqlite = new Database(sqlitePath, { readonly: true });
const pool = new Pool({
  connectionString: databaseUrl,
  ssl: process.env.PGSSLMODE === "disable" ? false : { rejectUnauthorized: false },
  max: 1
});

async function migrate() {
  const schemaDatabase = await openDatabase(databaseUrl);
  await schemaDatabase.close();

  const client = await pool.connect();
  try {
    const targetCount = await client.query(`
      SELECT
        (SELECT COUNT(*) FROM applications) +
        (SELECT COUNT(*) FROM clients) +
        (SELECT COUNT(*) FROM issued_licenses) AS count
    `);
    if (Number(targetCount.rows[0].count) > 0) {
      throw new Error("Database PostgreSQL sudah berisi data. Buat database tujuan kosong atau bersihkan secara manual.");
    }

    const applications = sqlite.prepare("SELECT * FROM applications").all();
    const clients = sqlite.prepare("SELECT * FROM clients").all();
    const licenses = sqlite.prepare("SELECT * FROM issued_licenses").all();

    await client.query("BEGIN");
    for (const row of applications) {
      await client.query(`
        INSERT INTO applications
          (id, app_code, app_name, app_secret, description, is_active, created_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
      `, [row.id, row.app_code, row.app_name, row.app_secret, row.description, row.is_active, row.created_at]);
    }
    for (const row of clients) {
      await client.query(`
        INSERT INTO clients (id, client_name, pic_name, no_wa, alamat, created_at)
        VALUES ($1, $2, $3, $4, $5, $6)
      `, [row.id, row.client_name, row.pic_name, row.no_wa, row.alamat, row.created_at]);
    }
    for (const row of licenses) {
      await client.query(`
        INSERT INTO issued_licenses
          (id, app_id, client_id, machine_id, plan_type, max_devices, expires_at,
           license_key, status, notes, created_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
      `, [
        row.id, row.app_id, row.client_id, row.machine_id, row.plan_type,
        row.max_devices, row.expires_at, row.license_key, row.status, row.notes,
        row.created_at
      ]);
    }

    await client.query(`
      SELECT setval(pg_get_serial_sequence('applications', 'id'), COALESCE(MAX(id), 1), MAX(id) IS NOT NULL)
      FROM applications
    `);
    await client.query(`
      SELECT setval(pg_get_serial_sequence('clients', 'id'), COALESCE(MAX(id), 1), MAX(id) IS NOT NULL)
      FROM clients
    `);
    await client.query(`
      SELECT setval(pg_get_serial_sequence('issued_licenses', 'id'), COALESCE(MAX(id), 1), MAX(id) IS NOT NULL)
      FROM issued_licenses
    `);
    await client.query("COMMIT");

    console.log(`Migrasi selesai: ${applications.length} aplikasi, ${clients.length} pelanggan, ${licenses.length} lisensi.`);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

migrate()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    sqlite.close();
    pool.end();
  });
