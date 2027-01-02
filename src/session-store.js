const session = require("express-session");

class PostgresSessionStore extends session.Store {
  constructor(databasePromise) {
    super();
    this.databasePromise = databasePromise;
  }

  async initialize() {
    const database = await this.databasePromise;
    await database.exec(`
      CREATE TABLE IF NOT EXISTS admin_sessions (
        sid TEXT PRIMARY KEY,
        sess JSONB NOT NULL,
        expired_at BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS admin_sessions_expired_at ON admin_sessions(expired_at);
    `);
  }

  async get(sid, callback) {
    try {
      const database = await this.databasePromise;
      const row = await database.get(
        "SELECT sess FROM admin_sessions WHERE sid = ? AND expired_at > ?",
        [sid, Date.now()]
      );
      callback(null, row ? row.sess : null);
    } catch (error) {
      callback(error);
    }
  }

  async set(sid, sess, callback = () => {}) {
    try {
      const database = await this.databasePromise;
      const expiry = sess.cookie?.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + 8 * 60 * 60 * 1000;
      await database.run(`
        INSERT INTO admin_sessions (sid, sess, expired_at)
        VALUES (?, ?, ?)
        ON CONFLICT (sid) DO UPDATE SET sess = EXCLUDED.sess, expired_at = EXCLUDED.expired_at
      `, [sid, sess, expiry]);
      if (Math.random() < 0.02) {
        await database.run("DELETE FROM admin_sessions WHERE expired_at <= ?", [Date.now()]);
      }
      callback(null);
    } catch (error) {
      callback(error);
    }
  }

  async destroy(sid, callback = () => {}) {
    try {
      const database = await this.databasePromise;
      await database.run("DELETE FROM admin_sessions WHERE sid = ?", [sid]);
      callback(null);
    } catch (error) {
      callback(error);
    }
  }

  async touch(sid, sess, callback = () => {}) {
    try {
      const database = await this.databasePromise;
      const expiry = sess.cookie?.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + 8 * 60 * 60 * 1000;
      await database.run("UPDATE admin_sessions SET expired_at = ? WHERE sid = ?", [expiry, sid]);
      callback(null);
    } catch (error) {
      callback(error);
    }
  }
}

module.exports = { PostgresSessionStore };
