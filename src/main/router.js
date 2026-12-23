const platform = require('./platform');
const ai = require('./ai');

/**
 * Simple relative/natural deadline parser for tasks and reminders.
 */
function parseWhen(text) {
  const s = String(text || '').toLowerCase();
  const now = new Date();

  const inMatch = s.match(/\bin\s+(\d+)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)\b/);
  if (inMatch) {
    const n = Number(inMatch[1]);
    const unit = inMatch[2];
    let mult = 60 * 1000;
    if (unit.startsWith('s')) mult = 1000;
    else if (unit.startsWith('h')) mult = 3600 * 1000;
    else if (unit.startsWith('d')) mult = 86400 * 1000;
    return now.getTime() + n * mult;
  }

  if (/\btomorrow\b/.test(s)) {
    const d = new Date(now);
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    return d.getTime();
  }
  if (/\btonight\b/.test(s)) {
    const d = new Date(now);
    d.setHours(20, 0, 0, 0);
    return d.getTime();
  }
  if (/\btoday\b/.test(s)) {
    const d = new Date(now);
    d.setHours(Math.min(22, now.getHours() + 2), 0, 0, 0);
    return d.getTime();
  }
  const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  for (let i = 0; i < days.length; i++) {
    if (s.includes(days[i])) {
      const d = new Date(now);
      let diff = (i - d.getDay() + 7) % 7;
      if (diff === 0) diff = 7;
      d.setDate(d.getDate() + diff);
      d.setHours(10, 0, 0, 0);
      return d.getTime();
    }
  }
  return null;
}

/**
 * Deterministic instant router (faithful to Itachi's <50ms command path before calling an AI model).
 * Supports English and light Hinglish phrasing.
 */
class Router {
  constructor({ db, guardian, secrets }) {
    this.db = db;
    this.guardian = guardian;
    this.secrets = secrets;
  }

  _guardAndLog(capability, args, triggerText, objective, fn, origin = 'owner') {
    const decision = this.guardian.evaluate({ capability, args, origin });
    if (decision.verdict === 'deny') {
      return {
        scene: 'notice',
        tone: 'warn',
        sound: 'warning',
        title: 'Blocked by Guardian',
        body: decision.reason,
      };
    }
    if (decision.verdict === 'ask') {
      const approval = this.guardian.requestApproval({
        capability,
        args,
        summary: objective,
        reason: decision.reason,
        origin,
      });
      return {
        scene: 'approval',
        tone: 'amber',
        sound: 'warning',
        title: 'Permission needed',
        body: `${objective}. ${decision.reason}`,
        approval,
      };
    }
    return fn().then((result) => {
      this.guardian.logAction({
        capability,
        origin,
        triggerText,
        objective,
        phase: 'executed',
        detail: { args, result },
      });
      return result;
    });
  }

  async handle(rawInput, { origin = 'owner', onPhase = () => {} } = {}) {
    const text = String(rawInput || '').trim();
    if (!text) return null;

    // Multi-step splitting (e.g. "open Safari; volume 40" or "add a task: milk and remind me in 10 minutes")
    if (text.includes(';')) {
      const parts = text.split(';').map((s) => s.trim()).filter(Boolean);
      if (parts.length > 1) {
        let last = null;
        const notes = [];
        for (const p of parts.slice(0, 5)) {
          last = await this.handleSingle(p, { origin, onPhase });
          if (last?.scene === 'approval') return last;
          if (last?.title) notes.push(last.title);
        }
        return { ...(last || {}), title: `${parts.length} steps done`, body: notes.join(' · ') };
      }
    }
    return this.handleSingle(text, { origin, onPhase });
  }

  async handleSingle(rawInput, { origin = 'owner', onPhase = () => {} } = {}) {
    const text = String(rawInput || '').trim();
    if (!text) return null;
    const lower = text.toLowerCase();

    // Emergency stop & resume
    if (/^(stop|halt|emergency stop|freeze)$/i.test(lower)) {
      this.guardian.emergencyStop(text);
      return { scene: 'notice', tone: 'amber', sound: 'dismiss', title: 'Emergency stop active', body: 'All actions are halted until you type "resume".' };
    }
    if (/^resume$/i.test(lower)) {
      this.guardian.resume('owner');
      return { scene: 'notice', tone: 'ok', sound: 'done', title: 'Resumed', body: 'Guardian is back to normal.' };
    }

    // Open Settings
    if (/^(settings|open settings|preferences|configure)$/i.test(lower)) {
      return { scene: 'settings', sound: 'panel', title: 'Settings', body: 'Configure your AI key, behaviour, voice, and permissions.' };
    }

    // Briefing / plan
    if (/^(what'?s my plan|my plan|plan today|briefing|today'?s plan|aaj ka plan|agenda)/i.test(lower)) {
      const tasks = this.db.listTasks({ includeDone: false });
      const reminders = this.db.listReminders({ includeFired: false });
      return {
        scene: 'briefing',
        sound: 'reveal',
        title: tasks.length ? `${tasks.length} open task${tasks.length === 1 ? '' : 's'} today` : 'Your day is clear',
        body: reminders.length
          ? `${reminders.length} upcoming reminder${reminders.length === 1 ? '' : 's'}.`
          : 'No pending reminders.',
        tasks,
        reminders,
      };
    }

    // Add task
    const taskMatch = text.match(/^(?:add\s+(?:a\s+)?task|new\s+task|task)[:\s]+(.+)/i);
    if (taskMatch) {
      const rawTitle = taskMatch[1].trim();
      const dueAt = parseWhen(rawTitle);
      const cleanTitle = rawTitle.replace(/\s+(?:by|on|at)\s+(?:tomorrow|tonight|today|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/i, '').trim();
      return this._guardAndLog('task.write', { title: cleanTitle, dueAt }, text, `Add task: ${cleanTitle}`, async () => {
        const task = this.db.addTask({ title: cleanTitle || rawTitle, dueAt });
        return {
          scene: 'notice',
          tone: 'ok',
          sound: 'done',
          title: 'Task added',
          body: `${task.title}${task.due_at ? ` · due ${new Date(task.due_at).toLocaleString()}` : ''}`,
          dataChanged: 'tasks',
        };
      }, origin);
    }

    // Complete task
    const doneMatch = text.match(/^(?:complete|finish|done|mark done)(?:\s+task)?[:\s]+(.+)/i);
    if (doneMatch) {
      const target = doneMatch[1].trim();
      return this._guardAndLog('task.write', { complete: target }, text, `Complete task: ${target}`, async () => {
        const done = this.db.completeTask(target);
        if (!done) {
          return { scene: 'notice', tone: 'warn', sound: 'warning', title: 'Task not found', body: `No open task matched "${target}".` };
        }
        return { scene: 'notice', tone: 'ok', sound: 'done', title: 'Task completed', body: done.title, dataChanged: 'tasks' };
      }, origin);
    }

    // List tasks
    if (/^(list tasks|show tasks|tasks|my tasks|todo)$/i.test(lower)) {
      return { scene: 'tasks', sound: 'panel', title: 'Tasks', body: 'Open and completed tasks stored locally in SQLite.' };
    }

    // Remind me
    const remMatch = text.match(/^remind\s+me\s+(?:to\s+)?(.+)/i);
    if (remMatch) {
      const body = remMatch[1].trim();
      const parsed = parseWhen(body);
      const remindAt = parsed || Date.now() + 15 * 60 * 1000;
      const cleanText = body.replace(/\bin\s+\d+\s*(?:s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)\b/i, '').trim() || body;
      return this._guardAndLog('reminder.write', { text: cleanText, remindAt }, text, `Set reminder: ${cleanText}`, async () => {
        const rem = this.db.addReminder(cleanText, remindAt);
        return {
          scene: 'notice',
          tone: 'ok',
          sound: 'done',
          title: 'Reminder set',
          body: `${rem.text} · ${new Date(rem.remind_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
          dataChanged: 'reminders',
        };
      }, origin);
    }

    // Remember fact
    const memMatch = text.match(/^(?:remember(?:\s+that)?|yaad rakh(?:na|o))[:\s]+(.+)/i);
    if (memMatch) {
      const fact = memMatch[1].trim();
      return this._guardAndLog('memory.write', { fact }, text, `Remember: ${fact}`, async () => {
        this.db.remember('owner', 'note', fact, 'owner');
        return {
          scene: 'notice',
          tone: 'ok',
          sound: 'done',
          title: 'Saved to memory',
          body: fact,
          dataChanged: 'memory',
        };
      }, origin);
    }

    // Recall memory
    if (/^(?:what do you remember|show memory|memory|recall)(?:\s+about\s+(.+))?$/i.test(lower)) {
      const m = lower.match(/about\s+(.+)$/i);
      const facts = this.db.listFacts(m ? m[1].trim() : '');
      return {
        scene: 'memory',
        sound: 'panel',
        title: facts.length ? `${facts.length} memor${facts.length === 1 ? 'y' : 'ies'}` : 'Memory is empty',
        body: facts.length ? facts.map((f) => f.value).slice(0, 5).join(' · ') : 'Tell me "remember that ..." to save facts.',
        facts,
      };
    }

    // Open URL
    const urlMatch = text.match(/^open\s+((?:https?:\/\/)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/\S*)?)$/i);
    if (urlMatch) {
      const targetUrl = urlMatch[1];
      return this._guardAndLog('url.open', { host: targetUrl }, text, `Open ${targetUrl}`, async () => {
        const res = await platform.openUrl(targetUrl);
        return { scene: 'notice', tone: 'ok', sound: 'done', title: 'Opened link', body: res.message };
      }, origin);
    }

    // Open app
    const openMatch = text.match(/^(?:open|launch|start)\s+(.+)/i);
    if (openMatch && !/^settings$/i.test(openMatch[1].trim())) {
      const appName = openMatch[1].trim();
      return this._guardAndLog('app.launch', { app: appName }, text, `Open ${appName}`, async () => {
        try {
          const res = await platform.openApp(appName);
          return { scene: 'notice', tone: 'ok', sound: 'done', title: 'Launched app', body: res.message };
        } catch (err) {
          return { scene: 'notice', tone: 'warn', sound: 'warning', title: `Could not open ${appName}`, body: err.message };
        }
      }, origin);
    }

    // Find files
    const findMatch = text.match(/^(?:find|search\s+files?)\s+(?:my\s+|for\s+)?(.+)/i);
    if (findMatch) {
      const query = findMatch[1].trim();
      const files = await platform.findFiles(query);
      this.guardian.logAction({ capability: 'files.read', origin, triggerText: text, objective: `Search files: ${query}`, detail: { count: files.length } });
      return {
        scene: 'reading',
        sound: 'reveal',
        title: files.length ? `Found ${files.length} file${files.length === 1 ? '' : 's'}` : `No files matching "${query}"`,
        body: files.length ? files.map((f) => f.path).join('\n') : 'Try a shorter filename.',
        files,
      };
    }

    // Volume
    const volMatch = text.match(/^(?:set\s+)?volume\s+(?:to\s+)?(\d{1,3})%?$/i);
    if (volMatch) {
      const level = Number(volMatch[1]);
      return this._guardAndLog('volume.set', { level }, text, `Set volume to ${level}%`, async () => {
        const res = await platform.setVolume(level);
        return { scene: 'notice', tone: 'ok', sound: 'done', title: 'Volume', body: res.message };
      }, origin);
    }

    // Media
    if (/^(pause|play|play\/pause|next track|previous track|mute|unmute)$/i.test(lower)) {
      const map = { pause: 'pause', play: 'play', 'play/pause': 'playpause', 'next track': 'next', 'previous track': 'prev', mute: 'mute', unmute: 'unmute' };
      const act = map[lower];
      return this._guardAndLog('media.control', { action: act }, text, `Media: ${act}`, async () => {
        const res = await platform.mediaControl(act);
        return { scene: 'notice', tone: 'ok', sound: 'done', title: 'Media', body: res.message };
      }, origin);
    }

    // Dark mode toggle
    if (/^(toggle dark mode|dark mode|light mode|switch theme)$/i.test(lower)) {
      return this._guardAndLog('theme.toggle', {}, text, 'Toggle macOS Dark Mode', async () => {
        const res = await platform.toggleDarkMode();
        return { scene: 'notice', tone: 'ok', sound: 'done', title: 'Appearance', body: res.message };
      }, origin);
    }

    // Lock screen
    if (/^(lock|lock screen|lock mac)$/i.test(lower)) {
      return this._guardAndLog('power.lock', {}, text, 'Lock display', async () => {
        const res = await platform.lockScreen();
        return { scene: 'notice', tone: 'ok', sound: 'done', title: 'Display locked', body: res.message };
      }, origin);
    }

    // Screenshot
    if (/^(screenshot|take a screenshot|capture screen)$/i.test(lower)) {
      return this._guardAndLog('screen.save', {}, text, 'Save screenshot to Desktop', async () => {
        const res = await platform.takeScreenshot();
        return { scene: 'notice', tone: 'ok', sound: 'done', title: 'Screenshot', body: res.message };
      }, origin);
    }

    // Quit app (consequential — goes through Guardian)
    const quitMatch = text.match(/^(?:quit|close)\s+(.+)/i);
    if (quitMatch) {
      const appName = quitMatch[1].trim();
      return this._guardAndLog('window.close', { app: appName }, text, `Quit ${appName}`, async () => {
        const res = await platform.quitApp(appName);
        return { scene: 'notice', tone: 'ok', sound: 'done', title: 'Closed app', body: res.message };
      }, 'model');
    }

    // Sleep Mac (always confirm)
    if (/^(sleep|sleep mac|put mac to sleep)$/i.test(lower)) {
      return this._guardAndLog('power.off', { action: 'sleep' }, text, 'Put your Mac to sleep', async () => {
        const res = await platform.systemSleep();
        return { scene: 'notice', tone: 'ok', sound: 'done', title: 'Sleeping', body: res.message };
      }, origin);
    }

    // Research / explain visually (Wikipedia + optional AI synthesis)
    const researchMatch = text.match(/^(?:research|explain|tell me about|who is|what is)\s+(.+)/i);
    if (researchMatch && /^(?:research|explain)\b/i.test(lower)) {
      const topic = researchMatch[1].replace(/\s+visually$/i, '').trim();
      onPhase('deep', `Researching ${topic}…`);
      let wiki = null;
      try {
        wiki = await ai.researchTopic(topic);
      } catch {
        wiki = null;
      }

      // If an AI key is configured, enrich the answer; otherwise show Wikipedia cleanly!
      const provider = this.db.getSetting('provider', 'gemini');
      const apiKey = this.secrets.get(provider);
      if (apiKey || provider === 'custom') {
        try {
          const reply = await this._callAI(text, wiki ? `Reference summary (${wiki.attribution}):\n${wiki.summary}` : '');
          return {
            scene: 'reading',
            sound: 'reveal',
            title: wiki?.title || topic,
            body: reply.text,
            sources: wiki?.sources || [],
            imageUrl: wiki?.imageUrl || null,
            attribution: wiki?.attribution || null,
            meta: { provider: reply.provider, model: reply.model },
          };
        } catch (err) {
          if (wiki) {
            return {
              scene: 'reading',
              sound: 'reveal',
              title: wiki.title,
              body: wiki.summary,
              sources: wiki.sources,
              imageUrl: wiki.imageUrl,
              attribution: wiki.attribution,
              note: `AI synthesis unavailable: ${err.message}`,
            };
          }
          return { scene: 'notice', tone: 'warn', sound: 'warning', title: 'Research error', body: err.message };
        }
      }

      if (wiki) {
        return {
          scene: 'reading',
          sound: 'reveal',
          title: wiki.title,
          body: wiki.summary,
          sources: wiki.sources,
          imageUrl: wiki.imageUrl,
          attribution: wiki.attribution,
        };
      }
      return { scene: 'notice', tone: 'warn', sound: 'warning', title: 'Nothing found', body: `Could not reach Wikipedia for "${topic}".` };
    }

    // Default: send to configured AI provider
    onPhase('deep', 'Thinking…');
    try {
      const reply = await this._callAI(text);
      return {
        scene: 'reading',
        sound: 'reveal',
        title: text.length > 64 ? `${text.slice(0, 61)}…` : text,
        body: reply.text,
        meta: { provider: reply.provider, model: reply.model },
      };
    } catch (err) {
      return {
        scene: 'notice',
        tone: 'warn',
        sound: 'warning',
        title: 'AI not ready',
        body: err.message,
      };
    }
  }

  async _callAI(userMessage, extraContext = '') {
    const provider = this.db.getSetting('provider', 'gemini');
    const model = this.db.getSetting('model', ai.PROVIDER_META[provider]?.defaultModel || '');
    const customBaseUrl = this.db.getSetting('customBaseUrl', 'http://localhost:11434/v1');
    const apiKey = this.secrets.get(provider);
    const shareTasks = this.db.getSetting('shareTasksWithAI', 'true') === 'true';
    const shareMemory = this.db.getSetting('shareMemoryWithAI', 'true') === 'true';
    const honorific = this.db.getSetting('honorific', '');
    const about = this.db.getSetting('about', '');
    const city = this.db.getSetting('city', '');

    const tasks = shareTasks ? this.db.listTasks({ includeDone: false }) : [];
    const facts = shareMemory ? this.db.listFacts('') : [];
    let systemPrompt = ai.buildSystemPrompt({ tasks, facts, honorific, about, city, platform: process.platform });
    if (extraContext) {
      systemPrompt += `\n\n${extraContext}`;
    }
    const history = this.db.listMessages(12);
    const res = await ai.askAI({ provider, apiKey, model, customBaseUrl, systemPrompt, history, userMessage });
    if (res?.model && res.model !== model) {
      this.db.setSetting('model', res.model);
    }
    return res;
  }
}

module.exports = { Router, parseWhen };
