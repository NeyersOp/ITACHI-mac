const crypto = require('crypto');
const { genId } = require('./db');

const RISK = {
  READ: 'read',
  REVERSIBLE: 'reversible',
  CONSEQUENTIAL: 'consequential',
  IRREVERSIBLE: 'irreversible',
};

const CAPABILITIES = {
  'memory.read': { risk: RISK.READ, what: 'look something up in memory' },
  'task.read': { risk: RISK.READ, what: 'read your tasks' },
  'web.read': { risk: RISK.READ, what: 'read public web pages' },
  'files.read': { risk: RISK.READ, what: 'search your files' },
  'screen.read': { risk: RISK.READ, what: 'check system status' },
  'memory.write': { risk: RISK.REVERSIBLE, what: 'remember something' },
  'task.write': { risk: RISK.REVERSIBLE, what: 'update your tasks' },
  'reminder.write': { risk: RISK.REVERSIBLE, what: 'set a reminder' },
  'app.launch': { risk: RISK.REVERSIBLE, what: 'open an application', scoped: 'app' },
  'url.open': { risk: RISK.REVERSIBLE, what: 'open a website', scoped: 'host' },
  'file.open': { risk: RISK.REVERSIBLE, what: 'open a file or folder' },
  'volume.set': { risk: RISK.REVERSIBLE, what: 'change the volume' },
  'media.control': { risk: RISK.REVERSIBLE, what: 'control media playback' },
  'theme.toggle': { risk: RISK.REVERSIBLE, what: 'toggle Dark Mode' },
  'screen.save': { risk: RISK.REVERSIBLE, what: 'save a screenshot' },
  'power.lock': { risk: RISK.REVERSIBLE, what: 'lock your Mac' },
  'window.close': { risk: RISK.CONSEQUENTIAL, what: 'quit or close an application', scoped: 'app' },
  'power.off': { risk: RISK.CONSEQUENTIAL, what: 'sleep, restart, or shut down your Mac', confirm: true },
  'files.delete': { risk: RISK.IRREVERSIBLE, what: 'delete files' },
  'command.run': { risk: RISK.IRREVERSIBLE, what: 'run a shell command' },
  'settings.write': { risk: RISK.IRREVERSIBLE, what: 'change settings', ownerOnly: true },
  'grant.write': { risk: RISK.IRREVERSIBLE, what: 'change permissions', ownerOnly: true },
};

const APPROVAL_TTL_MS = 10 * 60 * 1000;

/**
 * Guardian permission engine — port of Itachi.Core/Guardian/Guardian.cs.
 * Single gate from intent/model to action, with emergency stop, one-time approvals,
 * standing grants, and SHA-256 hash-chained audit logging.
 */
class Guardian {
  constructor(db) {
    this.db = db;
    this.halted = false;
  }

  get mode() {
    return (this.db.getSetting('autonomy', 'balanced') || 'balanced').toLowerCase();
  }

  emergencyStop(how = 'owner') {
    this.halted = true;
    const now = Date.now();
    this.db.run('UPDATE approvals SET status = "cancelled", decided_at = ? WHERE status = "pending"', [now]);
    this.db.appendAudit({
      actionId: genId('act'),
      phase: 'stopped',
      capability: 'emergency.stop',
      origin: 'owner',
      triggerText: how,
      objective: 'Emergency stop activated',
      detail: { how },
    });
  }

  resume(origin = 'owner') {
    if (origin !== 'owner') {
      throw new Error('Only the owner can resume after an emergency stop.');
    }
    this.halted = false;
    this.db.appendAudit({
      actionId: genId('act'),
      phase: 'resumed',
      capability: 'emergency.resume',
      origin: 'owner',
      triggerText: 'owner',
      objective: 'Emergency stop cleared',
      detail: {},
    });
  }

  _canonical(args) {
    return typeof args === 'string' ? args : JSON.stringify(args || {});
  }

  _boundHash(capability, argsStr) {
    return crypto.createHash('sha256').update(`${capability}\n${argsStr}`).digest('hex');
  }

  _getGrant(capability, capDef, argsStr) {
    let scope = '*';
    if (capDef.scoped) {
      try {
        const parsed = JSON.parse(argsStr);
        if (parsed && parsed[capDef.scoped]) {
          scope = String(parsed[capDef.scoped]).toLowerCase();
        }
      } catch {
        scope = '*';
      }
    }
    const row = this.db.get(
      'SELECT mode FROM grants WHERE capability = ? AND scope IN ("*", ?) AND (expires_at IS NULL OR expires_at > ?) ORDER BY (mode = "never") DESC, (scope = "*") ASC LIMIT 1',
      [capability, scope, Date.now()],
    );
    return row ? row.mode : null;
  }

  evaluate({ capability, args = {}, origin = 'owner', tainted = false, approvalId = null }) {
    const cap = CAPABILITIES[capability];
    if (!cap) return { verdict: 'deny', reason: `"${capability}" is not a recognized safe capability.` };
    if (this.halted && cap.risk !== RISK.READ) {
      return { verdict: 'deny', reason: 'Emergency stop is active. Type "resume" to re-enable actions.' };
    }
    if (cap.ownerOnly) {
      return origin === 'owner' && !tainted
        ? { verdict: 'allow', reason: 'Requested directly by you.' }
        : { verdict: 'deny', reason: 'Only you can change this directly.' };
    }
    if (origin === 'external' && cap.risk !== RISK.READ) {
      return { verdict: 'deny', reason: 'External content cannot trigger actions.' };
    }

    const argsStr = this._canonical(args);
    if (approvalId) {
      return this.redeemApproval(approvalId, capability, argsStr);
    }
    if (cap.risk === RISK.READ) return { verdict: 'allow', reason: 'Read-only action.' };

    const grant = this._getGrant(capability, cap, argsStr);
    if (grant === 'never') return { verdict: 'deny', reason: 'You blocked this permission in Settings.' };
    if (cap.risk === RISK.IRREVERSIBLE) {
      return { verdict: 'ask', reason: 'This cannot be undone, so it always needs your confirmation.' };
    }
    if (cap.confirm) {
      return { verdict: 'ask', reason: 'This interrupts your open apps, so I always check first.' };
    }
    if (tainted && cap.risk === RISK.CONSEQUENTIAL) {
      return { verdict: 'ask', reason: 'Follows from external content, so please confirm.' };
    }
    if (this.mode === 'observer' && origin !== 'owner') {
      return { verdict: 'ask', reason: 'Observer mode is active.' };
    }
    if (cap.risk === RISK.REVERSIBLE) {
      return origin === 'owner' || this.mode !== 'observer'
        ? { verdict: 'allow', reason: 'Routine and reversible.' }
        : { verdict: 'ask', reason: 'Observer mode is active.' };
    }
    if (grant === 'always' && this.mode !== 'observer') {
      return { verdict: 'allow', reason: 'Covered by your standing permission.' };
    }
    if (origin === 'owner') {
      return { verdict: 'allow', reason: 'Requested directly by you.' };
    }
    return { verdict: 'ask', reason: 'This makes a system change and needs your approval.' };
  }

  requestApproval({ capability, args = {}, summary, reason, origin = 'model' }) {
    const id = genId('apr');
    const now = Date.now();
    const expiresAt = now + APPROVAL_TTL_MS;
    const argsStr = this._canonical(args);
    this.db.run(
      'INSERT INTO approvals (id, capability, args, summary, reason, origin, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, "pending", ?, ?)',
      [id, capability, argsStr, summary, reason, origin, now, expiresAt],
    );
    this.db.appendAudit({
      actionId: id,
      phase: 'approval.requested',
      capability,
      origin,
      triggerText: summary,
      objective: reason,
      detail: args,
    });
    return {
      id,
      capability,
      args: argsStr,
      summary,
      reason,
      origin,
      status: 'pending',
      createdAt: now,
      expiresAt,
      bound: this._boundHash(capability, argsStr),
    };
  }

  decideApproval(id, approved) {
    const row = this.db.get('SELECT * FROM approvals WHERE id = ?', [id]);
    if (!row) return { ok: false, reason: 'Approval not found.' };
    if (row.status !== 'pending') return { ok: false, reason: `Approval is already ${row.status}.` };
    if (Date.now() > row.expires_at) {
      this.db.run('UPDATE approvals SET status = "expired", decided_at = ? WHERE id = ?', [Date.now(), id]);
      return { ok: false, reason: 'Approval expired.' };
    }
    const status = approved ? 'approved' : 'denied';
    this.db.run('UPDATE approvals SET status = ?, decided_at = ? WHERE id = ?', [status, Date.now(), id]);
    this.db.appendAudit({
      actionId: id,
      phase: `approval.${status}`,
      capability: row.capability,
      origin: 'owner',
      triggerText: row.summary,
      objective: approved ? 'Approved by owner' : 'Denied by owner',
      detail: JSON.parse(row.args || '{}'),
    });
    return { ok: true, status, approval: { ...row, args: JSON.parse(row.args || '{}') } };
  }

  redeemApproval(id, capability, argsStr) {
    const row = this.db.get('SELECT * FROM approvals WHERE id = ?', [id]);
    if (!row) return { verdict: 'deny', reason: 'Approval record not found.' };
    if (row.status !== 'approved') return { verdict: 'deny', reason: `Approval is ${row.status}.` };
    if (Date.now() > row.expires_at) return { verdict: 'deny', reason: 'Approval has expired.' };
    if (this._boundHash(row.capability, row.args) !== this._boundHash(capability, argsStr)) {
      return { verdict: 'deny', reason: 'Action parameters do not match what you approved.' };
    }
    this.db.run('UPDATE approvals SET status = "used", decided_at = ? WHERE id = ?', [Date.now(), id]);
    return { verdict: 'allow', reason: 'One-time approval redeemed.' };
  }

  listPendingApprovals() {
    const now = Date.now();
    this.db.run('UPDATE approvals SET status = "expired" WHERE status = "pending" AND expires_at <= ?', [now]);
    return this.db.all('SELECT * FROM approvals WHERE status = "pending" ORDER BY created_at DESC');
  }

  logAction({ capability, origin = 'owner', triggerText, objective, phase = 'executed', detail = {} }) {
    return this.db.appendAudit({
      actionId: genId('act'),
      phase,
      capability,
      origin,
      triggerText,
      objective,
      detail,
    });
  }
}

module.exports = { Guardian, CAPABILITIES, RISK };
