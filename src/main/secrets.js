const fs = require('fs');
const path = require('path');

/**
 * Encrypted API key storage backed by Electron safeStorage
 * (macOS Keychain on macOS, DPAPI on Windows, Secret Service on Linux).
 */
class SecretStore {
  constructor(filePath, safeStorage = null) {
    this.filePath = filePath;
    this.safeStorage = safeStorage;
    this._cache = this._load();
  }

  _canEncrypt() {
    try {
      return Boolean(this.safeStorage && this.safeStorage.isEncryptionAvailable());
    } catch {
      return false;
    }
  }

  _load() {
    if (!fs.existsSync(this.filePath)) return {};
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      return raw && typeof raw === 'object' ? raw : {};
    } catch {
      return {};
    }
  }

  _save() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this._cache, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.filePath);
  }

  set(provider, apiKey) {
    const clean = String(apiKey || '').trim();
    if (!clean) {
      delete this._cache[provider];
      this._save();
      return { encrypted: this._canEncrypt(), saved: false };
    }
    if (this._canEncrypt()) {
      const enc = this.safeStorage.encryptString(clean).toString('base64');
      this._cache[provider] = { mode: 'keychain', value: enc };
    } else {
      // Fallback when running outside Electron encryption context (e.g. headless CI)
      this._cache[provider] = { mode: 'plain-b64', value: Buffer.from(clean, 'utf8').toString('base64') };
    }
    this._save();
    return { encrypted: this._canEncrypt(), saved: true };
  }

  get(provider) {
    const entry = this._cache[provider];
    if (!entry) return '';
    try {
      if (entry.mode === 'keychain' && this._canEncrypt()) {
        return this.safeStorage.decryptString(Buffer.from(entry.value, 'base64'));
      }
      if (entry.mode === 'plain-b64') {
        return Buffer.from(entry.value, 'base64').toString('utf8');
      }
      return '';
    } catch {
      return '';
    }
  }

  status() {
    const out = {};
    for (const p of ['gemini', 'openai', 'anthropic', 'openrouter', 'groq', 'custom']) {
      const key = this.get(p);
      out[p] = {
        configured: Boolean(key),
        preview: key ? `${key.slice(0, 4)}…${key.slice(-3)}` : '',
        encrypted: this._cache[p]?.mode === 'keychain',
      };
    }
    return {
      encryptionAvailable: this._canEncrypt(),
      providers: out,
    };
  }
}

module.exports = { SecretStore };
