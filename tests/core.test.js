const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const fs = require('fs');

const { ItachiDb } = require('../src/main/db');
const { Guardian } = require('../src/main/guardian');
const { SecretStore } = require('../src/main/secrets');
const { Router, parseWhen } = require('../src/main/router');
const ai = require('../src/main/ai');

test('SQLite tasks, memory, reminders, and settings round-trip', async () => {
  const db = await ItachiDb.open(null);
  const t = db.addTask({ title: 'Edit video', dueAt: Date.now() + 60000 });
  assert.equal(t.title, 'Edit video');
  assert.equal(db.listTasks({ includeDone: false }).length, 1);

  const done = db.completeTask('edit');
  assert.equal(done.status, 'done');
  assert.equal(db.listTasks({ includeDone: false }).length, 0);
  assert.equal(db.listTasks({ includeDone: true }).length, 1);

  db.remember('owner', 'note', 'I film on Sundays');
  assert.equal(db.listFacts('sundays').length, 1);

  db.addReminder('Drink water', Date.now() - 1000);
  const due = db.popDueReminders(Date.now());
  assert.equal(due.length, 1);
  assert.equal(db.popDueReminders(Date.now()).length, 0);

  db.setSetting('provider', 'openai');
  assert.equal(db.getSetting('provider'), 'openai');
  db.close();
});

test('Audit hash chain verifies intact log and catches tampering', async () => {
  const db = await ItachiDb.open(null);
  db.appendAudit({ actionId: 'a1', phase: 'executed', capability: 'task.write', origin: 'owner', triggerText: 'add', objective: 'Add task 1', detail: {} });
  db.appendAudit({ actionId: 'a2', phase: 'executed', capability: 'memory.write', origin: 'owner', triggerText: 'rem', objective: 'Remember fact', detail: {} });
  assert.equal(db.verifyAuditChain().valid, true);
  assert.equal(db.verifyAuditChain().count, 2);

  // Tamper directly with row 1
  db.db.run('UPDATE audit_log SET objective = "TAMPERED" WHERE seq = 1');
  const check = db.verifyAuditChain();
  assert.equal(check.valid, false);
  assert.equal(check.brokenAt, 1);
  db.close();
});

test('Guardian enforces emergency stop and one-time bound approvals', async () => {
  const db = await ItachiDb.open(null);
  const g = new Guardian(db);

  // External origin cannot write
  assert.equal(g.evaluate({ capability: 'task.write', origin: 'external' }).verdict, 'deny');
  // Irreversible always asks
  assert.equal(g.evaluate({ capability: 'command.run', args: { cmd: 'ls' }, origin: 'owner' }).verdict, 'ask');
  // Confirm always asks (power.off)
  assert.equal(g.evaluate({ capability: 'power.off', args: { action: 'sleep' }, origin: 'owner' }).verdict, 'ask');

  // Request, approve, redeem once, fail on second redeem or mismatched args
  const apr = g.requestApproval({ capability: 'power.off', args: { action: 'sleep' }, summary: 'Sleep', reason: 'Always confirm', origin: 'owner' });
  const dec = g.decideApproval(apr.id, true);
  assert.equal(dec.ok, true);
  assert.equal(g.evaluate({ capability: 'power.off', args: { action: 'shutdown' }, origin: 'owner', approvalId: apr.id }).verdict, 'deny');
  assert.equal(g.evaluate({ capability: 'power.off', args: { action: 'sleep' }, origin: 'owner', approvalId: apr.id }).verdict, 'allow');
  assert.equal(g.evaluate({ capability: 'power.off', args: { action: 'sleep' }, origin: 'owner', approvalId: apr.id }).verdict, 'deny');

  // Emergency stop halts writes but keeps reads
  g.emergencyStop('test');
  assert.equal(g.evaluate({ capability: 'task.write', origin: 'owner' }).verdict, 'deny');
  assert.equal(g.evaluate({ capability: 'task.read', origin: 'owner' }).verdict, 'allow');
  g.resume('owner');
  assert.equal(g.evaluate({ capability: 'task.write', origin: 'owner' }).verdict, 'allow');
  db.close();
});

test('Router handles local commands, Hinglish memory, and approval flows', async () => {
  const db = await ItachiDb.open(null);
  const tmpFile = path.join(os.tmpdir(), `itachi-secrets-test-${Date.now()}.json`);
  const secrets = new SecretStore(tmpFile, null);
  const guardian = new Guardian(db);
  const router = new Router({ db, guardian, secrets });

  const add = await router.handle('add a task: ship macOS DMG tomorrow');
  assert.equal(add.tone, 'ok');
  assert.equal(db.listTasks({ includeDone: false }).length, 1);

  const mem = await router.handle('yaad rakhna I prefer Apple Silicon');
  assert.equal(mem.tone, 'ok');
  assert.equal(db.listFacts('apple').length, 1);

  const plan = await router.handle("what's my plan today");
  assert.equal(plan.scene, 'briefing');
  assert.equal(plan.tasks.length, 1);

  const sleep = await router.handle('sleep mac');
  assert.equal(sleep.scene, 'approval');
  assert.ok(sleep.approval.id);

  const stop = await router.handle('emergency stop');
  assert.equal(guardian.halted, true);
  assert.equal(stop.tone, 'amber');

  const blocked = await router.handle('add a task: should fail while halted');
  assert.equal(blocked.title, 'Blocked by Guardian');

  const resumed = await router.handle('resume');
  assert.equal(guardian.halted, false);
  assert.equal(resumed.tone, 'ok');

  if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  db.close();
});

test('parseWhen handles relative and day phrases', () => {
  const before = Date.now();
  const in10m = parseWhen('remind me to stretch in 10 minutes');
  assert.ok(in10m && in10m - before > 9 * 60 * 1000 && in10m - before < 11 * 60 * 1000);
  const tomorrow = parseWhen('submit report tomorrow');
  assert.ok(tomorrow && tomorrow > before);
  assert.equal(parseWhen('plain note without time'), null);
});

test('buildSystemPrompt includes tasks and memory facts', () => {
  const prompt = ai.buildSystemPrompt({
    tasks: [{ title: 'Record demo', due_at: null }],
    facts: [{ subject: 'owner', key: 'note', value: 'Uses Mac' }],
    honorific: 'Sir',
    platform: 'darwin',
  });
  assert.ok(prompt.includes('macOS'));
  assert.ok(prompt.includes('Record demo'));
  assert.ok(prompt.includes('Uses Mac'));
  assert.ok(prompt.includes('Sir'));
});

test('normalizeGeminiModel strips prefixes, spaces, dots, and rejects invalid names', () => {
  assert.equal(ai.normalizeGeminiModel('gemini-3.5-flash-lite'), 'gemini-3.5-flash-lite');
  assert.equal(ai.normalizeGeminiModel('  models/gemini-3.5-flash-lite. '), 'gemini-3.5-flash-lite');
  assert.equal(ai.normalizeGeminiModel('models/models/gemini-3.5-flash-lite'), 'gemini-3.5-flash-lite');
  assert.equal(ai.normalizeGeminiModel('google/gemini-2.0-flash-exp:free'), 'gemini-2.0-flash-exp');
  assert.equal(ai.normalizeGeminiModel('bad model name!'), 'gemini-3.5-flash-lite');
  assert.equal(ai.normalizeGeminiModel(''), 'gemini-3.5-flash-lite');
});
