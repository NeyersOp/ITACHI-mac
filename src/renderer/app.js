(async function () {
  const api = window.itachi;
  const sounds = window.ItachiSounds;
  const aperture = new window.ItachiAperture(document.getElementById('aperture-canvas'));

  let state = {
    settings: {},
    secrets: {},
    providers: {},
    tasks: [],
    facts: [],
    reminders: [],
    messages: [],
    approvals: [],
    halted: false,
    system: {},
    shortcuts: {},
    currentApproval: null,
  };

  const $ = (id) => document.getElementById(id);

  function setPhase(mode, label = '') {
    aperture.setState(mode);
    const dot = $('status-dot');
    const line = $('top-line');
    dot.className = 'brand-dot' + (mode === 'deep' ? ' deep' : mode === 'halted' ? ' halted' : '');
    line.className = mode === 'deep' ? 'deep' : mode === 'halted' ? 'halted' : '';
    if (label) $('status-label').textContent = label;
    else if (state.halted) $('status-label').textContent = 'Halted';
    else if (mode === 'idle') $('status-label').textContent = 'Quiet';
  }

  function speak(text) {
    if (state.settings.ttsEnabled !== 'true') return;
    if (!('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const short = String(text || '').slice(0, 360);
      const u = new SpeechSynthesisUtterance(short);
      u.rate = 1.02;
      window.speechSynthesis.speak(u);
    } catch {
      // ignore TTS errors
    }
  }

  function switchView(name) {
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${name}`));
    if (name === 'guardian') loadAudit();
    if (name === 'tasks') renderTasks();
    if (name === 'memory') renderFacts();
    if (name === 'settings') renderSettings();
    sounds.play('tick', 0.16);
  }

  function renderBadges() {
    const openTasks = state.tasks.filter((t) => t.status !== 'done').length;
    const tb = $('badge-tasks');
    tb.textContent = String(openTasks);
    tb.hidden = openTasks === 0;

    const ab = $('badge-approvals');
    ab.textContent = String(state.approvals.length);
    ab.hidden = state.approvals.length === 0;

    $('halt-banner').hidden = !state.halted;
    $('btn-stop').hidden = state.halted;
    if (state.halted) setPhase('halted', 'Halted');
  }

  function renderMessages() {
    const feed = $('chat-feed');
    feed.innerHTML = '';
    if (!state.messages.length) {
      const empty = document.createElement('p');
      empty.className = 'dim small';
      empty.textContent = 'Nothing yet. Try "what\'s my plan today" or "explain black holes visually".';
      feed.appendChild(empty);
      return;
    }
    for (const m of state.messages.slice(-16)) {
      const el = document.createElement('div');
      el.className = `msg ${m.role}`;
      const role = document.createElement('div');
      role.className = 'msg-role';
      role.textContent = m.role === 'user' ? 'You' : 'ITACHI';
      const body = document.createElement('div');
      body.className = 'msg-text';
      body.textContent = m.text;
      el.appendChild(role);
      el.appendChild(body);
      feed.appendChild(el);
    }
  }

  function showScene(result) {
    if (!result) return;
    if (result.scene === 'settings') { switchView('settings'); return; }
    if (result.scene === 'tasks') { switchView('tasks'); return; }
    if (result.scene === 'memory') { switchView('memory'); return; }

    if (result.sound) sounds.play(result.sound, 0.3);

    if (result.scene === 'approval' && result.approval) {
      state.currentApproval = result.approval;
      $('approval-title').textContent = result.title || 'Permission needed';
      $('approval-body').textContent = result.body || '';
      $('approval-box').hidden = false;
      setPhase('warn', 'Waiting for OK');
      renderBadges();
      return;
    }

    $('headline').textContent = result.title || 'Done.';
    $('subline').textContent = result.meta?.model ? `Answered by ${result.meta.provider} (${result.meta.model})` : (result.attribution || 'Local response.');

    const card = $('scene-card');
    card.hidden = false;
    $('scene-tag').textContent = (result.scene || 'RESULT').toUpperCase();
    $('scene-title').textContent = result.title || '';
    $('scene-body').textContent = result.body || '';

    const img = $('scene-image');
    if (result.imageUrl) {
      img.src = result.imageUrl;
      img.hidden = false;
    } else {
      img.hidden = true;
    }

    const fileBox = $('scene-files');
    fileBox.innerHTML = '';
    if (result.files && result.files.length) {
      fileBox.hidden = false;
      for (const f of result.files) {
        const b = document.createElement('button');
        b.className = 'source-pill';
        b.textContent = f.name;
        b.title = f.path;
        b.onclick = () => api.openPath(f.path);
        fileBox.appendChild(b);
      }
    } else {
      fileBox.hidden = true;
    }

    const srcBox = $('scene-sources');
    srcBox.innerHTML = '';
    if (result.sources && result.sources.length) {
      srcBox.hidden = false;
      for (const s of result.sources) {
        const b = document.createElement('button');
        b.className = 'source-pill';
        b.textContent = `${s.title} ↗`;
        b.onclick = () => api.openExternal(s.url);
        srcBox.appendChild(b);
      }
    } else {
      srcBox.hidden = true;
    }

    if (result.scene === 'reading' && result.body) speak(result.body);
    else if (result.title && result.tone !== 'warn') speak(result.title);

    setPhase(result.tone === 'warn' ? 'warn' : result.tone === 'ok' ? 'ok' : 'idle', result.tone === 'warn' ? 'Check note' : 'Ready');
    if (result.tone === 'ok') {
      setTimeout(() => { if (!state.halted) setPhase('idle', 'Quiet'); }, 2200);
    }
  }

  function renderTasks() {
    const list = $('task-list');
    list.innerHTML = '';
    const open = state.tasks.filter((t) => t.status !== 'done').length;
    $('tasks-summary').textContent = `${open} open · ${state.tasks.length - open} done`;

    if (!state.tasks.length) {
      const li = document.createElement('li');
      li.innerHTML = '<span class="dim">No tasks yet.</span>';
      list.appendChild(li);
    } else {
      for (const t of state.tasks) {
        const li = document.createElement('li');
        if (t.status === 'done') li.className = 'done';
        const left = document.createElement('div');
        const title = document.createElement('div');
        title.className = 'item-title';
        title.textContent = t.title;
        left.appendChild(title);
        if (t.due_at) {
          const meta = document.createElement('div');
          meta.className = 'item-meta';
          meta.textContent = `Due ${new Date(t.due_at).toLocaleString()}`;
          left.appendChild(meta);
        }
        const actions = document.createElement('div');
        actions.className = 'item-actions';
        const toggle = document.createElement('button');
        toggle.className = 'link-btn';
        toggle.textContent = t.status === 'done' ? 'Reopen' : 'Done';
        toggle.onclick = async () => {
          state.tasks = t.status === 'done' ? await api.reopenTask(t.id) : await api.completeTask(t.id);
          sounds.play('done', 0.25);
          renderTasks();
          renderBadges();
        };
        const del = document.createElement('button');
        del.className = 'link-btn dim';
        del.textContent = 'Delete';
        del.onclick = async () => {
          state.tasks = await api.deleteTask(t.id);
          renderTasks();
          renderBadges();
        };
        actions.append(toggle, del);
        li.append(left, actions);
        list.appendChild(li);
      }
    }

    const rlist = $('reminder-list');
    rlist.innerHTML = '';
    if (!state.reminders.length) {
      const li = document.createElement('li');
      li.innerHTML = '<span class="dim">No upcoming reminders. Say "remind me to drink water in 20 min".</span>';
      rlist.appendChild(li);
    } else {
      for (const r of state.reminders) {
        const li = document.createElement('li');
        const left = document.createElement('div');
        left.innerHTML = `<div class="item-title"></div><div class="item-meta"></div>`;
        left.querySelector('.item-title').textContent = r.text;
        left.querySelector('.item-meta').textContent = new Date(r.remind_at).toLocaleString();
        const del = document.createElement('button');
        del.className = 'link-btn dim';
        del.textContent = 'Cancel';
        del.onclick = async () => {
          state.reminders = await api.deleteReminder(r.id);
          renderTasks();
        };
        li.append(left, del);
        rlist.appendChild(li);
      }
    }
  }

  function renderFacts() {
    const list = $('fact-list');
    list.innerHTML = '';
    if (!state.facts.length) {
      const li = document.createElement('li');
      li.innerHTML = '<span class="dim">Memory is empty.</span>';
      list.appendChild(li);
      return;
    }
    for (const f of state.facts) {
      const li = document.createElement('li');
      const left = document.createElement('div');
      const title = document.createElement('div');
      title.textContent = f.value;
      const meta = document.createElement('div');
      meta.className = 'item-meta';
      meta.textContent = `${f.subject}.${f.key} · ${new Date(f.updated_at).toLocaleDateString()}`;
      left.append(title, meta);
      const del = document.createElement('button');
      del.className = 'link-btn dim';
      del.textContent = 'Forget';
      del.onclick = async () => {
        state.facts = await api.forgetFact(f.id);
        renderFacts();
      };
      li.append(left, del);
      list.appendChild(li);
    }
  }

  async function loadAudit() {
    const { entries, integrity } = await api.getAudit();
    $('chain-status').textContent = integrity.valid
      ? `Audit chain verified (${integrity.count} entries)`
      : `Chain warning at #${integrity.brokenAt}: ${integrity.reason}`;

    const pendingWrap = $('guardian-approvals');
    const pList = $('guardian-approval-list');
    pList.innerHTML = '';
    if (state.approvals.length) {
      pendingWrap.hidden = false;
      for (const a of state.approvals) {
        const li = document.createElement('li');
        const info = document.createElement('div');
        info.innerHTML = `<div>${a.summary}</div><div class="item-meta">${a.reason}</div>`;
        const btns = document.createElement('div');
        btns.className = 'item-actions';
        const allow = document.createElement('button');
        allow.className = 'btn-signal';
        allow.textContent = 'Approve';
        allow.onclick = () => resolveApproval(a.id, true);
        const deny = document.createElement('button');
        deny.className = 'btn-ghost';
        deny.textContent = 'Deny';
        deny.onclick = () => resolveApproval(a.id, false);
        btns.append(deny, allow);
        li.append(info, btns);
        pList.appendChild(li);
      }
    } else {
      pendingWrap.hidden = true;
    }

    const list = $('audit-list');
    list.innerHTML = '';
    if (!entries.length) {
      const li = document.createElement('li');
      li.innerHTML = '<span class="dim">No actions recorded yet.</span>';
      list.appendChild(li);
      return;
    }
    for (const e of entries) {
      const li = document.createElement('li');
      const left = document.createElement('div');
      const t = document.createElement('div');
      t.textContent = e.objective || e.capability;
      const meta = document.createElement('div');
      meta.className = 'item-meta';
      meta.textContent = `${e.phase} · ${e.capability} · ${e.hash.slice(0, 10)}`;
      left.append(t, meta);
      const time = document.createElement('span');
      time.className = 'item-meta';
      time.textContent = new Date(e.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      li.append(left, time);
      list.appendChild(li);
    }
  }

  async function resolveApproval(id, approved) {
    const res = await api.decideApproval(id, approved);
    state.approvals = res.approvals || [];
    state.currentApproval = null;
    $('approval-box').hidden = true;
    sounds.play(approved ? 'done' : 'dismiss', 0.25);
    showScene({ scene: 'notice', tone: res.ok && approved ? 'ok' : 'warn', title: approved ? 'Approval processed' : 'Denied', body: res.message });
    renderBadges();
    loadAudit();
  }

  function renderSettings() {
    const sel = $('set-provider');
    sel.innerHTML = '';
    for (const [id, info] of Object.entries(state.providers)) {
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = info.name;
      if (state.settings.provider === id) opt.selected = true;
      sel.appendChild(opt);
    }

    const p = state.settings.provider || 'gemini';
    const meta = state.providers[p] || {};
    $('set-model').value = state.settings.model || meta.defaultModel || '';
    $('set-custom-url').value = state.settings.customBaseUrl || 'http://localhost:11434/v1';
    $('custom-url-wrap').hidden = p !== 'custom';
    $('set-autonomy').value = state.settings.autonomy || 'balanced';
    $('set-eye').value = state.settings.eyeStyle || 'original';
    $('set-honorific').value = state.settings.honorific || '';
    $('set-sounds').checked = state.settings.soundsEnabled !== 'false';
    $('set-tts').checked = state.settings.ttsEnabled === 'true';
    $('set-motion').checked = state.settings.reducedMotion === 'true';
    $('set-share-tasks').checked = state.settings.shareTasksWithAI !== 'false';
    $('set-share-mem').checked = state.settings.shareMemoryWithAI !== 'false';

    const ps = state.secrets?.providers?.[p];
    $('key-state').textContent = ps?.configured ? `(saved: ${ps.preview})` : p === 'custom' ? '(optional for local Ollama/LM Studio)' : '(not set)';
    $('keystore-status').textContent = state.secrets?.encryptionAvailable
      ? state.system?.isMac ? 'Keys protected by macOS Keychain' : 'Keys encrypted with OS credential store'
      : 'OS encryption unavailable in this context';

    const link = $('provider-key-link');
    if (meta.keyUrl) {
      link.hidden = false;
      link.onclick = (e) => { e.preventDefault(); api.openExternal(meta.keyUrl); };
    } else {
      link.hidden = true;
    }

    const sc = $('shortcuts-list');
    sc.innerHTML = '';
    for (const [label, key] of Object.entries(state.shortcuts || {})) {
      const span = document.createElement('span');
      span.className = 'shortcut-pill';
      span.innerHTML = `<kbd>${key}</kbd>${label}`;
      sc.appendChild(span);
    }

    $('system-meta').textContent = `Running on ${state.system.platform} (${state.system.arch}) · ${state.system.totalMemGb} GB RAM`;
  }

  async function runCommand(raw) {
    const text = String(raw || '').trim();
    if (!text) return;
    $('cmd-input').value = '';
    setPhase('deep', 'Working…');
    try {
      const res = await api.sendCommand(text);
      if (!res) return;
      state.messages = res.messages;
      state.tasks = res.tasks;
      state.facts = res.facts;
      state.reminders = res.reminders;
      state.approvals = res.approvals;
      state.halted = res.halted;
      renderBadges();
      renderMessages();
      showScene(res.result);
    } catch (err) {
      showScene({ scene: 'notice', tone: 'warn', sound: 'warning', title: 'Error', body: err.message });
    }
  }

  // Voice input via Web Speech API (supported inside Chromium/Electron where available)
  let recognition = null;
  let listening = false;
  function toggleVoice() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      showScene({ scene: 'notice', tone: 'warn', sound: 'warning', title: 'Voice unavailable', body: 'Speech recognition is not enabled in this build. You can type or use macOS Dictation (Fn twice).' });
      return;
    }
    if (listening && recognition) {
      recognition.stop();
      return;
    }
    recognition = new SpeechRec();
    recognition.lang = 'en-US';
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.onstart = () => {
      listening = true;
      $('btn-mic').classList.add('listening');
      setPhase('listen', 'Listening…');
      sounds.play('listen', 0.25);
    };
    recognition.onresult = (e) => {
      const transcript = Array.from(e.results).map((r) => r[0].transcript).join('');
      $('cmd-input').value = transcript;
      if (e.results[e.results.length - 1].isFinal) {
        recognition.stop();
        runCommand(transcript);
      }
    };
    recognition.onerror = (e) => {
      listening = false;
      $('btn-mic').classList.remove('listening');
      setPhase('idle', 'Quiet');
      if (e.error !== 'no-speech' && e.error !== 'aborted') {
        showScene({ scene: 'notice', tone: 'warn', title: 'Voice input error', body: e.error });
      }
    };
    recognition.onend = () => {
      listening = false;
      $('btn-mic').classList.remove('listening');
      if (!state.halted) setPhase('idle', 'Quiet');
    };
    recognition.start();
  }

  // Wire events
  document.querySelectorAll('.nav-btn').forEach((b) => b.addEventListener('click', () => switchView(b.dataset.view)));
  document.querySelectorAll('.chip').forEach((c) => c.addEventListener('click', () => runCommand(c.dataset.cmd)));

  $('btn-send').addEventListener('click', () => runCommand($('cmd-input').value));
  $('cmd-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      runCommand($('cmd-input').value);
    }
  });
  $('btn-mic').addEventListener('click', toggleVoice);
  $('scene-dismiss').addEventListener('click', () => {
    $('scene-card').hidden = true;
    sounds.play('dismiss', 0.2);
  });
  $('approval-allow').addEventListener('click', () => state.currentApproval && resolveApproval(state.currentApproval.id, true));
  $('approval-deny').addEventListener('click', () => state.currentApproval && resolveApproval(state.currentApproval.id, false));
  $('btn-stop').addEventListener('click', async () => {
    const res = await api.emergencyStop();
    state.halted = res.halted;
    state.approvals = res.approvals;
    sounds.play('dismiss', 0.3);
    renderBadges();
  });
  $('btn-resume').addEventListener('click', async () => {
    const res = await api.resumeGuardian();
    state.halted = res.halted;
    sounds.play('done', 0.25);
    setPhase('idle', 'Quiet');
    renderBadges();
  });
  $('btn-min').addEventListener('click', () => api.minimizeWindow());
  $('btn-hide').addEventListener('click', () => api.hideWindow());
  $('btn-clear-chat').addEventListener('click', async () => {
    state.messages = await api.clearHistory();
    renderMessages();
  });

  $('task-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = $('task-input').value.trim();
    if (!title) return;
    const dueVal = $('task-due').value;
    state.tasks = await api.addTask({ title, dueAt: dueVal ? new Date(dueVal).getTime() : null });
    $('task-input').value = '';
    $('task-due').value = '';
    sounds.play('done', 0.22);
    renderTasks();
    renderBadges();
  });

  $('fact-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const value = $('fact-value').value.trim();
    if (!value) return;
    state.facts = await api.addFact({
      subject: $('fact-subject').value.trim() || 'owner',
      key: $('fact-key').value.trim() || 'note',
      value,
    });
    $('fact-value').value = '';
    sounds.play('done', 0.22);
    renderFacts();
  });

  $('set-provider').addEventListener('change', async (e) => {
    const p = e.target.value;
    state.settings = await api.setSetting('provider', p);
    const defModel = state.providers[p]?.defaultModel || '';
    state.settings = await api.setSetting('model', defModel);
    renderSettings();
  });
  $('set-model').addEventListener('change', async (e) => { state.settings = await api.setSetting('model', e.target.value.trim()); });
  $('set-custom-url').addEventListener('change', async (e) => { state.settings = await api.setSetting('customBaseUrl', e.target.value.trim()); });
  $('set-autonomy').addEventListener('change', async (e) => { state.settings = await api.setSetting('autonomy', e.target.value); });
  $('set-eye').addEventListener('change', async (e) => {
    state.settings = await api.setSetting('eyeStyle', e.target.value);
    aperture.setPrefs({ eyeStyle: e.target.value });
  });
  $('set-honorific').addEventListener('change', async (e) => { state.settings = await api.setSetting('honorific', e.target.value.trim()); });
  $('set-sounds').addEventListener('change', async (e) => {
    state.settings = await api.setSetting('soundsEnabled', e.target.checked ? 'true' : 'false');
    sounds.setEnabled(e.target.checked);
  });
  $('set-tts').addEventListener('change', async (e) => { state.settings = await api.setSetting('ttsEnabled', e.target.checked ? 'true' : 'false'); });
  $('set-motion').addEventListener('change', async (e) => {
    state.settings = await api.setSetting('reducedMotion', e.target.checked ? 'true' : 'false');
    aperture.setPrefs({ reducedMotion: e.target.checked });
  });
  $('set-share-tasks').addEventListener('change', async (e) => { state.settings = await api.setSetting('shareTasksWithAI', e.target.checked ? 'true' : 'false'); });
  $('set-share-mem').addEventListener('change', async (e) => { state.settings = await api.setSetting('shareMemoryWithAI', e.target.checked ? 'true' : 'false'); });

  $('btn-save-key').addEventListener('click', async () => {
    const p = $('set-provider').value;
    const key = $('set-apikey').value.trim();
    const res = await api.setApiKey(p, key);
    state.secrets = res.status;
    $('set-apikey').value = '';
    $('ai-test-result').textContent = res.saved
      ? res.encrypted ? 'Saved securely in Keychain.' : 'Saved.'
      : 'Key cleared.';
    sounds.play('done', 0.25);
    renderSettings();
  });

  $('btn-test-ai').addEventListener('click', async () => {
    const p = $('set-provider').value;
    const out = $('ai-test-result');
    out.textContent = 'Testing…';
    setPhase('deep', 'Testing AI…');
    try {
      const res = await api.testAI({
        provider: p,
        model: $('set-model').value.trim(),
        customBaseUrl: $('set-custom-url').value.trim(),
      });
      out.textContent = `Connected (${res.latencyMs} ms) — ${res.model}`;
      sounds.play('done', 0.25);
      setPhase('ok', 'Connected');
      setTimeout(() => setPhase('idle', 'Quiet'), 1800);
    } catch (err) {
      out.textContent = `Failed: ${err.message}`;
      sounds.play('warning', 0.25);
      setPhase('warn', 'Check key');
    }
  });

  // Main-process push events
  api.onEvent((evt) => {
    if (evt.type === 'phase') {
      setPhase(evt.phase, evt.label);
    } else if (evt.type === 'focus') {
      if (evt.mode === 'settings') switchView('settings');
      else if (evt.mode === 'command') { switchView('cockpit'); $('cmd-input').focus(); }
      else if (evt.mode === 'voice') { switchView('cockpit'); toggleVoice(); }
      else switchView('cockpit');
    } else if (evt.type === 'dismiss') {
      $('scene-card').hidden = true;
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      sounds.play('dismiss', 0.2);
    } else if (evt.type === 'halted') {
      state.halted = true;
      renderBadges();
    } else if (evt.type === 'reminder') {
      sounds.play('wake', 0.35);
      showScene({ scene: 'notice', tone: 'ok', title: 'Reminder', body: evt.reminder.text });
    }
  });

  // Boot!
  const boot = await api.getBootstrap();
  state = { ...state, ...boot };
  if (state.system && !state.system.isMac) document.body.classList.add('non-mac');
  sounds.setEnabled(state.settings.soundsEnabled !== 'false');
  aperture.setPrefs({
    reducedMotion: state.settings.reducedMotion === 'true',
    eyeStyle: state.settings.eyeStyle || 'original',
  });
  renderBadges();
  renderMessages();
  renderTasks();
  renderFacts();
  renderSettings();
  sounds.play('startup', 0.24);

  // Friendly first-run nudge if no AI key saved yet
  const curProvider = state.settings.provider || 'gemini';
  if (curProvider !== 'custom' && !state.secrets?.providers?.[curProvider]?.configured) {
    $('subline').textContent = 'Local commands work right away. Open Settings → AI to add a key for chat & reasoning.';
  }
})();
