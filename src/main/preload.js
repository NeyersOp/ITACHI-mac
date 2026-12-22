const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('itachi', {
  getBootstrap: () => ipcRenderer.invoke('itachi:bootstrap'),
  getTelemetry: () => ipcRenderer.invoke('itachi:telemetry'),
  sendCommand: (text) => ipcRenderer.invoke('itachi:command', text),
  getTasks: () => ipcRenderer.invoke('itachi:tasks:list'),
  addTask: (payload) => ipcRenderer.invoke('itachi:tasks:add', payload),
  completeTask: (id) => ipcRenderer.invoke('itachi:tasks:complete', id),
  reopenTask: (id) => ipcRenderer.invoke('itachi:tasks:reopen', id),
  deleteTask: (id) => ipcRenderer.invoke('itachi:tasks:delete', id),
  getFacts: (query) => ipcRenderer.invoke('itachi:facts:list', query),
  addFact: (payload) => ipcRenderer.invoke('itachi:facts:add', payload),
  forgetFact: (id) => ipcRenderer.invoke('itachi:facts:delete', id),
  getReminders: () => ipcRenderer.invoke('itachi:reminders:list'),
  deleteReminder: (id) => ipcRenderer.invoke('itachi:reminders:delete', id),
  getAudit: () => ipcRenderer.invoke('itachi:audit:list'),
  decideApproval: (id, approved) => ipcRenderer.invoke('itachi:approval:decide', { id, approved }),
  emergencyStop: () => ipcRenderer.invoke('itachi:guardian:stop'),
  resumeGuardian: () => ipcRenderer.invoke('itachi:guardian:resume'),
  setSetting: (key, value) => ipcRenderer.invoke('itachi:settings:set', { key, value }),
  setApiKey: (provider, key) => ipcRenderer.invoke('itachi:secrets:set', { provider, key }),
  listModels: (payload) => ipcRenderer.invoke('itachi:ai:models', payload),
  testAI: (payload) => ipcRenderer.invoke('itachi:ai:test', payload),
  openDataDir: () => ipcRenderer.invoke('itachi:openDataDir'),
  clearHistory: () => ipcRenderer.invoke('itachi:messages:clear'),
  openExternal: (url) => ipcRenderer.invoke('itachi:openExternal', url),
  openPath: (p) => ipcRenderer.invoke('itachi:openPath', p),
  hideWindow: () => ipcRenderer.send('itachi:window:hide'),
  minimizeWindow: () => ipcRenderer.send('itachi:window:minimize'),
  toggleFullscreen: () => ipcRenderer.send('itachi:window:fullscreen'),
  onEvent: (handler) => {
    const listener = (_evt, payload) => handler(payload);
    ipcRenderer.on('itachi:event', listener);
    return () => ipcRenderer.removeListener('itachi:event', listener);
  },
});
