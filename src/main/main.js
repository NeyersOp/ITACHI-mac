const { app, BrowserWindow, ipcMain, Tray, Menu, globalShortcut, nativeImage, safeStorage, shell, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const { ItachiDb } = require('./db');
const { SecretStore } = require('./secrets');
const { Guardian } = require('./guardian');
const { Router } = require('./router');
const platform = require('./platform');
const ai = require('./ai');
const { getTelemetry } = require('./telemetry');

let mainWindow = null;
let tray = null;
let db = null;
let secrets = null;
let guardian = null;
let router = null;
let reminderTimer = null;
let telemetryTimer = null;

function getAssetPath(...parts) {
  return path.join(__dirname, '..', '..', 'assets', ...parts);
}

function sendEvent(type, data = {}) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('itachi:event', { type, ...data });
  }
}

function createWindow() {
  const isMac = process.platform === 'darwin';
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 820,
    minWidth: 1020,
    minHeight: 640,
    show: false,
    title: 'ITACHI',
    backgroundColor: '#020509',
    frame: false,
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    vibrancy: isMac ? 'hud' : undefined,
    visualEffectState: isMac ? 'active' : undefined,
    roundedCorners: true,
    icon: getAssetPath('icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
}

function toggleWindow(focusMode = null) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isVisible() && mainWindow.isFocused() && !focusMode) {
    mainWindow.hide();
    return;
  }
  mainWindow.show();
  mainWindow.focus();
  if (focusMode) {
    sendEvent('focus', { mode: focusMode });
  }
}

function createTray() {
  try {
    const iconFile = process.platform === 'darwin'
      ? getAssetPath('trayTemplate.png')
      : getAssetPath('icon.png');
    if (!fs.existsSync(iconFile)) return;
    const img = nativeImage.createFromPath(iconFile);
    if (process.platform === 'darwin') {
      img.setTemplateImage(true);
    }
    tray = new Tray(img.resize({ width: 18, height: 18 }));
    tray.setToolTip('ITACHI — Personal AI Assistant');
    const menu = Menu.buildFromTemplate([
      { label: 'Show Cockpit', click: () => toggleWindow('cockpit') },
      { label: 'Ask / Type', click: () => toggleWindow('command') },
      { label: 'Talk', click: () => toggleWindow('voice') },
      { type: 'separator' },
      { label: 'Settings', click: () => toggleWindow('settings') },
      { label: 'Emergency Stop', click: () => { guardian.emergencyStop('menu bar'); sendEvent('halted', { halted: true }); } },
      { type: 'separator' },
      { label: 'Quit ITACHI', click: () => { app.isQuitting = true; app.quit(); } },
    ]);
    tray.setContextMenu(menu);
    tray.on('click', () => toggleWindow('command'));
  } catch {
    // Tray creation is optional if unsupported in environment
  }
}

function registerShortcuts() {
  const bindings = process.platform === 'darwin'
    ? [
        ['CommandOrControl+Alt+H', () => toggleWindow('cockpit')],
        ['CommandOrControl+Alt+Space', () => toggleWindow('command')],
        ['CommandOrControl+Alt+V', () => toggleWindow('voice')],
        ['CommandOrControl+Alt+X', () => sendEvent('dismiss')],
      ]
    : [
        ['Control+Alt+H', () => toggleWindow('cockpit')],
        ['Control+Alt+Space', () => toggleWindow('command')],
        ['Control+Alt+V', () => toggleWindow('voice')],
        ['Control+Alt+X', () => sendEvent('dismiss')],
      ];

  for (const [accel, fn] of bindings) {
    try {
      globalShortcut.register(accel, fn);
    } catch {
      // Ignore shortcut collision with OS or other apps
    }
  }
}

function registerIpc() {
  ipcMain.handle('itachi:bootstrap', () => ({
    settings: db.getAllSettings(),
    secrets: secrets.status(),
    providers: ai.PROVIDER_META,
    tasks: db.listTasks({ includeDone: true }),
    facts: db.listFacts(''),
    reminders: db.listReminders({ includeFired: false }),
    messages: db.listMessages(40),
    approvals: guardian.listPendingApprovals(),
    halted: guardian.halted,
    system: platform.systemInfo(),
    auditCheck: db.verifyAuditChain(),
    shortcuts: process.platform === 'darwin'
      ? { cockpit: '⌘⌥H', type: '⌘⌥Space', talk: '⌘⌥V', dismiss: '⌘⌥X' }
      : { cockpit: 'Ctrl+Alt+H', type: 'Ctrl+Alt+Space', talk: 'Ctrl+Alt+V', dismiss: 'Ctrl+Alt+X' },
  }));

  ipcMain.handle('itachi:telemetry', () => getTelemetry());

  ipcMain.handle('itachi:command', async (_evt, text) => {
    const clean = String(text || '').trim();
    if (!clean) return null;
    db.addMessage('user', clean);
    const result = await router.handle(clean, {
      origin: 'owner',
      onPhase: (phase, label) => sendEvent('phase', { phase, label }),
    });
    if (result) {
      db.addMessage('assistant', result.body || result.title || '', {
        title: result.title,
        scene: result.scene,
        sources: result.sources || [],
        attribution: result.attribution || null,
      });
    }
    return {
      result,
      messages: db.listMessages(40),
      tasks: db.listTasks({ includeDone: true }),
      facts: db.listFacts(''),
      reminders: db.listReminders({ includeFired: false }),
      approvals: guardian.listPendingApprovals(),
      halted: guardian.halted,
    };
  });

  ipcMain.handle('itachi:tasks:list', () => db.listTasks({ includeDone: true }));
  ipcMain.handle('itachi:tasks:add', (_evt, payload) => {
    const t = db.addTask(payload || {});
    guardian.logAction({ capability: 'task.write', triggerText: 'ui', objective: `Add task: ${t.title}` });
    return db.listTasks({ includeDone: true });
  });
  ipcMain.handle('itachi:tasks:complete', (_evt, id) => {
    const t = db.completeTask(id);
    if (t) guardian.logAction({ capability: 'task.write', triggerText: 'ui', objective: `Complete task: ${t.title}` });
    return db.listTasks({ includeDone: true });
  });
  ipcMain.handle('itachi:tasks:reopen', (_evt, id) => {
    db.reopenTask(id);
    return db.listTasks({ includeDone: true });
  });
  ipcMain.handle('itachi:tasks:delete', (_evt, id) => {
    db.deleteTask(id);
    return db.listTasks({ includeDone: true });
  });

  ipcMain.handle('itachi:facts:list', (_evt, query) => db.listFacts(query || ''));
  ipcMain.handle('itachi:facts:add', (_evt, { subject, key, value }) => {
    db.remember(subject || 'owner', key || 'note', value, 'owner');
    guardian.logAction({ capability: 'memory.write', triggerText: 'ui', objective: `Remember: ${value}` });
    return db.listFacts('');
  });
  ipcMain.handle('itachi:facts:delete', (_evt, id) => {
    db.forgetFact(id);
    return db.listFacts('');
  });

  ipcMain.handle('itachi:reminders:list', () => db.listReminders({ includeFired: false }));
  ipcMain.handle('itachi:reminders:delete', (_evt, id) => {
    db.deleteReminder(id);
    return db.listReminders({ includeFired: false });
  });

  ipcMain.handle('itachi:audit:list', () => ({
    entries: db.listAudit(100),
    integrity: db.verifyAuditChain(),
  }));

  ipcMain.handle('itachi:approval:decide', async (_evt, { id, approved }) => {
    const decision = guardian.decideApproval(id, approved);
    if (!decision.ok) return { ok: false, message: decision.reason, approvals: guardian.listPendingApprovals() };
    if (!approved) {
      return { ok: true, message: 'Action denied.', approvals: guardian.listPendingApprovals() };
    }
    const { capability, args } = decision.approval;
    const gate = guardian.evaluate({ capability, args, origin: 'owner', approvalId: id });
    if (gate.verdict !== 'allow') {
      return { ok: false, message: gate.reason, approvals: guardian.listPendingApprovals() };
    }
    try {
      let msg = 'Action completed.';
      if (capability === 'window.close' && args.app) {
        msg = (await platform.quitApp(args.app)).message;
      } else if (capability === 'power.off') {
        msg = (await platform.systemSleep()).message;
      }
      guardian.logAction({ capability, origin: 'owner', triggerText: 'approved', objective: decision.approval.summary, phase: 'executed', detail: args });
      return { ok: true, message: msg, approvals: guardian.listPendingApprovals() };
    } catch (err) {
      return { ok: false, message: err.message, approvals: guardian.listPendingApprovals() };
    }
  });

  ipcMain.handle('itachi:guardian:stop', () => {
    guardian.emergencyStop('cockpit button');
    return { halted: true, approvals: guardian.listPendingApprovals() };
  });

  ipcMain.handle('itachi:guardian:resume', () => {
    guardian.resume('owner');
    return { halted: false };
  });

  ipcMain.handle('itachi:settings:set', (_evt, { key, value }) => {
    db.setSetting(key, value);
    return db.getAllSettings();
  });

  ipcMain.handle('itachi:secrets:set', (_evt, { provider, key }) => {
    const res = secrets.set(provider, key);
    return { ...res, status: secrets.status() };
  });

  ipcMain.handle('itachi:ai:models', async (_evt, payload) => {
    const provider = payload?.provider || db.getSetting('provider', 'gemini');
    const apiKey = payload?.apiKey || secrets.get(provider);
    const customBaseUrl = payload?.customBaseUrl || db.getSetting('customBaseUrl', 'http://localhost:11434/v1');
    return ai.listModels({ provider, apiKey, customBaseUrl });
  });

  ipcMain.handle('itachi:ai:test', async (_evt, payload) => {
    const provider = payload?.provider || db.getSetting('provider', 'gemini');
    const apiKey = payload?.apiKey || secrets.get(provider);
    let model = payload?.model || db.getSetting('model', ai.PROVIDER_META[provider]?.defaultModel || '');
    if (provider === 'gemini') model = ai.normalizeGeminiModel(model);
    const customBaseUrl = payload?.customBaseUrl || db.getSetting('customBaseUrl', 'http://localhost:11434/v1');
    const res = await ai.testConnection({ provider, apiKey, model, customBaseUrl });
    if (res?.model) db.setSetting('model', res.model);
    return res;
  });

  ipcMain.handle('itachi:messages:clear', () => {
    db.clearMessages();
    return [];
  });

  ipcMain.handle('itachi:openExternal', (_evt, url) => {
    if (/^https?:\/\//i.test(String(url || ''))) {
      shell.openExternal(url);
    }
  });

  ipcMain.handle('itachi:openDataDir', () => {
    const dataDir = path.join(app.getPath('userData'), 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    return shell.openPath(dataDir);
  });

  ipcMain.handle('itachi:openPath', (_evt, p) => {
    if (p) shell.openPath(p);
  });

  ipcMain.on('itachi:window:hide', () => mainWindow && mainWindow.hide());
  ipcMain.on('itachi:window:minimize', () => mainWindow && mainWindow.minimize());
  ipcMain.on('itachi:window:fullscreen', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
    }
  });
}

function startTelemetryLoop() {
  const push = async () => {
    if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible()) return;
    try {
      const data = await getTelemetry();
      sendEvent('telemetry', { telemetry: data });
    } catch {
      // ignore transient telemetry failure
    }
  };
  setTimeout(push, 400);
  telemetryTimer = setInterval(push, 1500);
}

function startReminderLoop() {
  reminderTimer = setInterval(() => {
    if (!db) return;
    const due = db.popDueReminders(Date.now());
    for (const r of due) {
      sendEvent('reminder', { reminder: r });
      if (Notification.isSupported()) {
        new Notification({ title: 'ITACHI Reminder', body: r.text }).show();
      }
    }
  }, 5000);
}

app.whenReady().then(async () => {
  const dataDir = path.join(app.getPath('userData'), 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  db = await ItachiDb.open(path.join(dataDir, 'itachi.sqlite'));
  secrets = new SecretStore(path.join(dataDir, 'secrets.json'), safeStorage);
  guardian = new Guardian(db);
  router = new Router({ db, guardian, secrets });

  if (process.platform === 'darwin' && app.dock) {
    try {
      app.dock.setIcon(getAssetPath('icon.png'));
    } catch {
      // ignore
    }
  }

  registerIpc();
  createWindow();
  createTray();
  registerShortcuts();
  startReminderLoop();
  startTelemetryLoop();

  app.on('activate', () => toggleWindow('cockpit'));
});

app.on('before-quit', () => {
  app.isQuitting = true;
  if (reminderTimer) clearInterval(reminderTimer);
  if (telemetryTimer) clearInterval(telemetryTimer);
  globalShortcut.unregisterAll();
  if (db) db.close();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
