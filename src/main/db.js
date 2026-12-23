const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const initSqlJs = require('sql.js');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'todo',
  due_at INTEGER,
  hard INTEGER NOT NULL DEFAULT 0,
  priority INTEGER NOT NULL DEFAULT 2,
  estimate_min INTEGER NOT NULL DEFAULT 30,
  notes TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  done_at INTEGER
);
CREATE INDEX IF NOT EXISTS ix_tasks_status ON tasks(status, due_at);

CREATE TABLE IF NOT EXISTS facts (
  id TEXT PRIMARY KEY,
  subject TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'owner',
  confidence REAL NOT NULL DEFAULT 1.0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_facts_key ON facts(subject, key);

CREATE TABLE IF NOT EXISTS reminders (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  remind_at INTEGER NOT NULL,
  fired INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_reminders_due ON reminders(fired, remind_at);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  text TEXT NOT NULL,
  meta TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS grants (
  capability TEXT NOT NULL,
  scope TEXT NOT NULL,
  mode TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  PRIMARY KEY (capability, scope)
);

CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  capability TEXT NOT NULL,
  args TEXT NOT NULL,
  summary TEXT NOT NULL,
  reason TEXT NOT NULL,
  origin TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  decided_at INTEGER
);

CREATE TABLE IF NOT EXISTS audit_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  action_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  phase TEXT NOT NULL,
  capability TEXT NOT NULL,
  origin TEXT NOT NULL,
  trigger_text TEXT NOT NULL,
  objective TEXT NOT NULL,
  detail TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  hash TEXT NOT NULL
);
`;

function genId(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function sha256(str) {
  return crypto.createHash('sha256').update(String(str)).digest('hex');
}

function resolveWasmPath() {
  const candidates = [
    path.join(__dirname, '..', '..', 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm'),
    typeof process.resourcesPath === 'string'
      ? path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm')
      : null,
  ].filter(Boolean);

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return require.resolve('sql.js/dist/sql-wasm.wasm');
}

class ItachiDb {
  constructor(SQL, db, filePath) {
    this.SQL = SQL;
    this.db = db;
    this.filePath = filePath; // null means in-memory (tests)
    this.db.run(SCHEMA);
    this._ensureDefaults();
    if (this.filePath) {
      this._persist();
      this._dailyBackup();
    }
  }

  static async open(filePath = null) {
    const wasmPath = resolveWasmPath();
    const wasmBinary = fs.readFileSync(wasmPath);
    const SQL = await initSqlJs({ wasmBinary });

    let db;
    if (filePath && fs.existsSync(filePath)) {
      const data = fs.readFileSync(filePath);
      db = new SQL.Database(data);
    } else {
      db = new SQL.Database();
    }
    if (filePath) {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
    }
    return new ItachiDb(SQL, db, filePath);
  }

  _ensureDefaults() {
    const defaults = {
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
      customBaseUrl: 'http://localhost:11434/v1',
      autonomy: 'balanced',
      eyeStyle: 'original',
      honorific: '',
      reducedMotion: 'false',
      soundsEnabled: 'true',
      ttsEnabled: 'true',
      soundTheme: 'v2',
      language: 'auto',
      shareMemoryWithAI: 'true',
      shareTasksWithAI: 'true',
      onboarded: 'false',
    };
    const now = Date.now();
    for (const [k, v] of Object.entries(defaults)) {
      this.db.run('INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)', [k, v, now]);
    }
    // Migrate deprecated Gemini default models so existing installs work immediately
    const curProv = this.get('SELECT value FROM settings WHERE key = ?', ['provider'])?.value;
    const curModel = this.get('SELECT value FROM settings WHERE key = ?', ['model'])?.value;
    if (curProv === 'gemini' && (curModel === 'gemini-2.5-flash' || curModel === 'gemini-2.0-flash')) {
      this.db.run('UPDATE settings SET value = ?, updated_at = ? WHERE key = ?', ['gemini-3.5-flash-lite', now, 'model']);
    }
  }

  _persist() {
    if (!this.filePath) return;
    const data = Buffer.from(this.db.export());
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, this.filePath);
  }

  _dailyBackup() {
    if (!this.filePath || !fs.existsSync(this.filePath)) return;
    try {
      const backupDir = path.join(path.dirname(this.filePath), 'backups');
      fs.mkdirSync(backupDir, { recursive: true });
      const stamp = new Date().toISOString().slice(0, 10);
      const target = path.join(backupDir, `itachi-${stamp}.sqlite`);
      if (!fs.existsSync(target)) {
        fs.copyFileSync(this.filePath, target);
      }
      // Keep last 7 daily backups
      const files = fs.readdirSync(backupDir)
        .filter((f) => f.startsWith('itachi-') && f.endsWith('.sqlite'))
        .sort()
        .reverse();
      for (const old of files.slice(7)) {
        fs.unlinkSync(path.join(backupDir, old));
      }
    } catch {
      // Non-fatal backup failure
    }
  }

  all(sql, params = []) {
    const stmt = this.db.prepare(sql);
    stmt.bind(params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    stmt.free();
    return rows;
  }

  get(sql, params = []) {
    const rows = this.all(sql, params);
    return rows[0] || null;
  }

  run(sql, params = []) {
    this.db.run(sql, params);
    this._persist();
  }

  // Settings
  getSetting(key, fallback = null) {
    const row = this.get('SELECT value FROM settings WHERE key = ?', [key]);
    return row ? row.value : fallback;
  }

  getAllSettings() {
    const rows = this.all('SELECT key, value FROM settings');
    const out = {};
    for (const r of rows) out[r.key] = r.value;
    return out;
  }

  setSetting(key, value) {
    this.run(
      'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
      [key, String(value ?? ''), Date.now()],
    );
  }

  // Tasks
  addTask({ title, dueAt = null, hard = false, priority = 2, estimateMin = 30, notes = '' }) {
    const clean = String(title || '').trim();
    if (!clean) throw new Error('Task title is required.');
    const now = Date.now();
    const id = genId('tsk');
    this.run(
      'INSERT INTO tasks (id, title, status, due_at, hard, priority, estimate_min, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, clean, 'todo', dueAt, hard ? 1 : 0, priority, estimateMin, notes || '', now, now],
    );
    return this.getTask(id);
  }

  getTask(id) {
    return this.get('SELECT * FROM tasks WHERE id = ?', [id]);
  }

  listTasks({ includeDone = false } = {}) {
    if (includeDone) {
      return this.all('SELECT * FROM tasks ORDER BY (status = "done") ASC, COALESCE(due_at, 9999999999999) ASC, priority ASC, created_at DESC');
    }
    return this.all('SELECT * FROM tasks WHERE status != "done" ORDER BY COALESCE(due_at, 9999999999999) ASC, priority ASC, created_at DESC');
  }

  completeTask(idOrQuery) {
    let task = this.getTask(idOrQuery);
    if (!task) {
      const needle = String(idOrQuery || '').trim().toLowerCase();
      task = this.listTasks({ includeDone: false }).find((t) => t.title.toLowerCase().includes(needle));
    }
    if (!task) return null;
    const now = Date.now();
    this.run('UPDATE tasks SET status = "done", done_at = ?, updated_at = ? WHERE id = ?', [now, now, task.id]);
    return this.getTask(task.id);
  }

  reopenTask(id) {
    const now = Date.now();
    this.run('UPDATE tasks SET status = "todo", done_at = NULL, updated_at = ? WHERE id = ?', [now, id]);
    return this.getTask(id);
  }

  deleteTask(id) {
    this.run('DELETE FROM tasks WHERE id = ?', [id]);
  }

  // Memory (facts)
  remember(subject, key, value, source = 'owner') {
    const subj = String(subject || 'user').trim().toLowerCase();
    const k = String(key || 'note').trim().toLowerCase();
    const val = String(value || '').trim();
    if (!val) throw new Error('Memory value cannot be empty.');
    const now = Date.now();
    const existing = this.get('SELECT id FROM facts WHERE subject = ? AND key = ? ORDER BY updated_at DESC LIMIT 1', [subj, k]);
    if (existing && k !== 'note') {
      this.run('UPDATE facts SET value = ?, source = ?, updated_at = ? WHERE id = ?', [val, source, now, existing.id]);
      return this.get('SELECT * FROM facts WHERE id = ?', [existing.id]);
    }
    const id = genId('mem');
    this.run(
      'INSERT INTO facts (id, subject, key, value, source, confidence, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [id, subj, k, val, source, 1.0, now, now],
    );
    return this.get('SELECT * FROM facts WHERE id = ?', [id]);
  }

  listFacts(query = '') {
    const q = String(query || '').trim().toLowerCase();
    if (!q) {
      return this.all('SELECT * FROM facts ORDER BY updated_at DESC LIMIT 200');
    }
    const like = `%${q}%`;
    return this.all(
      'SELECT * FROM facts WHERE LOWER(subject) LIKE ? OR LOWER(key) LIKE ? OR LOWER(value) LIKE ? ORDER BY updated_at DESC LIMIT 100',
      [like, like, like],
    );
  }

  forgetFact(id) {
    this.run('DELETE FROM facts WHERE id = ?', [id]);
  }

  // Reminders
  addReminder(text, remindAt) {
    const clean = String(text || '').trim();
    if (!clean) throw new Error('Reminder text is required.');
    const id = genId('rem');
    this.run(
      'INSERT INTO reminders (id, text, remind_at, fired, created_at) VALUES (?, ?, ?, 0, ?)',
      [id, clean, remindAt, Date.now()],
    );
    return this.get('SELECT * FROM reminders WHERE id = ?', [id]);
  }

  listReminders({ includeFired = false } = {}) {
    return includeFired
      ? this.all('SELECT * FROM reminders ORDER BY remind_at DESC LIMIT 100')
      : this.all('SELECT * FROM reminders WHERE fired = 0 ORDER BY remind_at ASC');
  }

  popDueReminders(now = Date.now()) {
    const due = this.all('SELECT * FROM reminders WHERE fired = 0 AND remind_at <= ? ORDER BY remind_at ASC', [now]);
    for (const r of due) {
      this.run('UPDATE reminders SET fired = 1 WHERE id = ?', [r.id]);
    }
    return due;
  }

  deleteReminder(id) {
    this.run('DELETE FROM reminders WHERE id = ?', [id]);
  }

  // Chat history
  addMessage(role, text, meta = null) {
    const id = genId('msg');
    this.run(
      'INSERT INTO messages (id, role, text, meta, created_at) VALUES (?, ?, ?, ?, ?)',
      [id, role, String(text || ''), meta ? JSON.stringify(meta) : null, Date.now()],
    );
    return id;
  }

  listMessages(limit = 60) {
    const rows = this.all('SELECT * FROM messages ORDER BY created_at DESC LIMIT ?', [limit]);
    return rows.reverse().map((r) => ({
      ...r,
      meta: r.meta ? JSON.parse(r.meta) : null,
    }));
  }

  clearMessages() {
    this.run('DELETE FROM messages');
  }

  // Append-only SHA-256 hash-chained audit ledger
  appendAudit({ actionId, phase, capability, origin, triggerText, objective, detail = {} }) {
    const last = this.get('SELECT hash FROM audit_log ORDER BY seq DESC LIMIT 1');
    const prevHash = last ? last.hash : 'GENESIS';
    const at = Date.now();
    const detailStr = typeof detail === 'string' ? detail : JSON.stringify(detail);
    const payload = [prevHash, actionId, at, phase, capability, origin, triggerText, objective, detailStr].join('|');
    const hash = sha256(payload);
    this.run(
      'INSERT INTO audit_log (action_id, at, phase, capability, origin, trigger_text, objective, detail, prev_hash, hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [actionId, at, phase, capability, origin, String(triggerText || ''), String(objective || ''), detailStr, prevHash, hash],
    );
    return hash;
  }

  listAudit(limit = 100) {
    return this.all('SELECT * FROM audit_log ORDER BY seq DESC LIMIT ?', [limit]);
  }

  verifyAuditChain() {
    const rows = this.all('SELECT * FROM audit_log ORDER BY seq ASC');
    let expectedPrev = 'GENESIS';
    for (const r of rows) {
      if (r.prev_hash !== expectedPrev) {
        return { valid: false, brokenAt: r.seq, count: rows.length, reason: 'prev_hash mismatch' };
      }
      const payload = [r.prev_hash, r.action_id, r.at, r.phase, r.capability, r.origin, r.trigger_text, r.objective, r.detail].join('|');
      const expectedHash = sha256(payload);
      if (r.hash !== expectedHash) {
        return { valid: false, brokenAt: r.seq, count: rows.length, reason: 'hash mismatch' };
      }
      expectedPrev = r.hash;
    }
    return { valid: true, brokenAt: null, count: rows.length };
  }

  close() {
    try {
      this._persist();
      this.db.close();
    } catch {
      // ignore close errors
    }
  }
}

module.exports = { ItachiDb, genId, sha256 };
