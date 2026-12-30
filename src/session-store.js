const session = require("express-session");

class SQLiteSessionStore extends session.Store {
  constructor(database) {
    super();
    this.database = database;
    database.exec(`
      CREATE TABLE IF NOT EXISTS admin_sessions (
        sid TEXT PRIMARY KEY,
        sess TEXT NOT NULL,
        expired_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS admin_sessions_expired_at ON admin_sessions(expired_at);
    `);
    this.getStatement = database.prepare("SELECT sess FROM admin_sessions WHERE sid = ? AND expired_at > ?");
    this.setStatement = database.prepare("INSERT OR REPLACE INTO admin_sessions (sid, sess, expired_at) VALUES (?, ?, ?)");
    this.destroyStatement = database.prepare("DELETE FROM admin_sessions WHERE sid = ?");
    this.touchStatement = database.prepare("UPDATE admin_sessions SET expired_at = ? WHERE sid = ?");
    this.cleanupStatement = database.prepare("DELETE FROM admin_sessions WHERE expired_at <= ?");
  }

  get(sid, callback) {
    try {
      const row = this.getStatement.get(sid, Date.now());
      callback(null, row ? JSON.parse(row.sess) : null);
    } catch (error) {
      callback(error);
    }
  }

  set(sid, sess, callback = () => {}) {
    try {
      const expiry = sess.cookie?.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + 8 * 60 * 60 * 1000;
      this.setStatement.run(sid, JSON.stringify(sess), expiry);
      if (Math.random() < 0.02) this.cleanupStatement.run(Date.now());
      callback(null);
    } catch (error) {
      callback(error);
    }
  }

  destroy(sid, callback = () => {}) {
    try {
      this.destroyStatement.run(sid);
      callback(null);
    } catch (error) {
      callback(error);
    }
  }

  touch(sid, sess, callback = () => {}) {
    try {
      const expiry = sess.cookie?.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + 8 * 60 * 60 * 1000;
      this.touchStatement.run(expiry, sid);
      callback(null);
    } catch (error) {
      callback(error);
    }
  }
}

module.exports = { SQLiteSessionStore };
