(async function () {
  const api = window.itachi;
  const sounds = window.ItachiSounds;
  const oculus = new window.ItachiVisuals.Oculus(document.getElementById('oculus-canvas'));
  const cpuMatrix = new window.ItachiVisuals.CpuMatrix3D(document.getElementById('cores-canvas'));
  const storagePillars = new window.ItachiVisuals.StoragePillars3D(document.getElementById('storage-canvas'));

  const $ = (id) => document.getElementById(id);

  let state = {
    settings: {},
    secrets: {},
    providers: {},
    tasks: [],
    facts: [],
    reminders: [],
    approvals: [],
    halted: false,
    deepFocus: false,
    system: {},
    shortcuts: {},
    currentApproval: null,
  };

  // Build segmented bars + waveform bars once
  function initBars() {
    for (const id of ['bar-cpu', 'bar-mem', 'bar-drive']) {
      const el = $(id);
      el.innerHTML = '';
      for (let i = 0; i < 22; i++) {
        const s = document.createElement('span');
        s.className = 'seg';
        el.appendChild(s);
      }
    }
    const wave = $('voice-wave');
    wave.innerHTML = '';
    for (let i = 0; i < 26; i++) wave.appendChild(document.createElement('i'));
  }

  function setSegBar(id, pct, warn = false) {
    const segs = $(id).children;
    const filled = Math.round((Math.max(0, Math.min(100, pct)) / 100) * segs.length);
    for (let i = 0; i < segs.length; i++) {
      segs[i].className = i < filled ? (warn ? 'seg warn' : 'seg on') : 'seg';
    }
  }

  // Live Clock (center trapezoid header)
  function updateClock() {
    const now = new Date();
    $('clock-time').textContent = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    $('clock-date').textContent = now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
  }

  // Deep Focus toggle (Cyan <-> Molten Gold theme matching deep-focus.jpg!)
  function setDeepFocus(on) {
    state.deepFocus = Boolean(on);
    document.body.classList.toggle('deep-focus', state.deepFocus);
    oculus.setDeepFocus(state.deepFocus);
    cpuMatrix.setDeepFocus(state.deepFocus);
    storagePillars.setDeepFocus(state.deepFocus);
    $('focus-badge').hidden = !state.deepFocus;
    document.querySelector('.dock-btn[data-act="deep"]').classList.toggle('active', state.deepFocus);
    if (state.deepFocus) sounds.play('activate', 0.28);
  }

  function setPhase(mode, label = '') {
    oculus.setState(mode);
    if (label) {
      $('voice-status').textContent = label;
      $('core-pill-text').textContent = label;
    } else if (state.halted) {
      $('voice-status').textContent = 'Halted';
      $('core-pill-text').textContent = 'Halted';
    } else {
      $('voice-status').textContent = 'Ready';
      $('core-pill-text').textContent = hasActiveAI() ? 'Core ready' : 'Add AI key';
    }
    const waveBars = $('voice-wave').children;
    const active = mode === 'listen' || mode === 'deep';
    for (let i = 0; i < waveBars.length; i++) {
      waveBars[i].style.height = active ? `${4 + Math.round(Math.random() * 14)}px` : '2px';
      waveBars[i].style.opacity = active ? '0.9' : '0.4';
    }
  }

  function hasActiveAI() {
    const p = state.settings.provider || 'gemini';
    return p === 'custom' || Boolean(state.secrets?.providers?.[p]?.configured);
  }

  function renderTelemetry(t) {
    if (!t) return;
    $('stat-cpu').textContent = `${t.cpuPct}%`;
    setSegBar('bar-cpu', t.cpuPct, state.deepFocus || t.cpuPct > 85);

    $('stat-mem').textContent = `${t.memPct}%`;
    setSegBar('bar-mem', t.memPct, state.deepFocus || t.memPct > 88);

    if (t.primaryDrive) {
      $('stat-drive-label').textContent = `Drive ${t.primaryDrive.label}`;
      $('stat-drive').textContent = `${Math.round(t.primaryDrive.freeGb)} GB free`;
      $('stat-drive').classList.toggle('low', t.primaryDrive.low);
      setSegBar('bar-drive', t.primaryDrive.usedPct, t.primaryDrive.low || state.deepFocus);
    }

    if (t.net) {
      $('stat-down').textContent = `↓ Down ${t.net.downText}`;
      $('stat-up').textContent = `↑ Up ${t.net.upText}`;
    } else {
      $('stat-down').textContent = `Load ${t.loadAvg}`;
      $('stat-up').textContent = `Up ${t.uptimeMin}m`;
    }

    if (t.battery && t.battery.percent >= 0 && !state.halted) {
      const icon = t.battery.charging ? '⚡ ' : '';
      $('core-pill-text').textContent = `${icon}Battery ${t.battery.percent}%`;
    }

    $('cores-meta').textContent = `${t.threads} threads`;
    cpuMatrix.push(t.cores || []);

    $('storage-total').textContent = `${t.totalFreeGb} GB free`;
    storagePillars.update(t.drives || []);
  }

  // TODAY timeline axis + real open tasks
  function renderToday() {
    const open = state.tasks.filter((t) => t.status !== 'done');
    $('today-count').textContent = `${open.length} open`;

    const axis = $('timeline-axis');
    axis.innerHTML = '<div class="timeline-now-bar" id="timeline-now-bar"></div>';
    const nowHour = new Date().getHours();
    const startH = Math.max(6, Math.min(13, nowHour - 3));
    for (let i = 0; i < 10; i++) {
      const h = (startH + i) % 24;
      const lbl = h === 0 ? '12 am' : h < 12 ? `${h} am` : h === 12 ? '12 pm' : `${h - 12} pm`;
      const sp = document.createElement('span');
      sp.textContent = lbl;
      axis.appendChild(sp);
    }
    const bar = $('timeline-now-bar');
    const ratio = Math.max(0, Math.min(1, (nowHour - startH) / 9));
    bar.style.top = `${Math.round(ratio * 78)}%`;

    const box = $('today-items');
    box.innerHTML = '';
    const items = [
      ...open.map((t) => ({ kind: 'task', id: t.id, title: t.title, due: t.due_at, note: t.notes })),
      ...state.reminders.map((r) => ({ kind: 'rem', id: r.id, title: r.text, due: r.remind_at, note: 'Reminder' })),
    ];
    if (!items.length) {
      box.innerHTML = '<div class="today-empty">Your day is clear.<br/>Press <strong>Type</strong> and say “add a task: …”.</div>';
      return;
    }
    for (const item of items.slice(0, 6)) {
      const el = document.createElement('div');
      el.className = 'today-item';
      const late = item.due && item.due < Date.now();
      const dueStr = item.due
        ? new Date(item.due).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
        : 'Anytime';
      el.innerHTML = `<div class="today-due ${late ? 'late' : ''}"></div><div class="today-title"></div><div class="today-note"></div>`;
      el.querySelector('.today-due').textContent = late ? `Late · ${dueStr}` : dueStr;
      el.querySelector('.today-title').textContent = item.title;
      el.querySelector('.today-note').textContent = item.kind === 'rem' ? 'Reminder' : (item.note || 'Click to mark done');
      if (item.kind === 'task') {
        el.onclick = async () => {
          state.tasks = await api.completeTask(item.id);
          sounds.play('done', 0.25);
          renderToday();
          renderModalTasks();
          showNotice('Task completed', item.title);
        };
      }
      box.appendChild(el);
    }
  }

  function renderAccounts() {
    const p = state.settings.provider || 'gemini';
    const meta = state.providers[p] || {};
    const ps = state.secrets?.providers?.[p];
    $('acct-ai').textContent = p === 'custom'
      ? `Local endpoint: ${state.settings.model || 'custom'}`
      : ps?.configured
      ? `${meta.name} connected (${ps.preview})`
      : 'No AI key configured yet — click Controls.';
    const enc = state.secrets?.encryptionAvailable ? 'Keychain encrypted' : 'Local store';
    $('acct-sec').textContent = `${enc} · Guardian ${state.settings.autonomy || 'balanced'}`;
    $('core-pill-text').textContent = state.halted ? 'Halted' : hasActiveAI() ? 'Core ready' : 'Add AI key';
  }

  // Research Diagram (matches research.jpg!)
  function showResearch(result) {
    const stage = $('research-stage');
    const center = $('center');
    const srcBox = $('research-sources');
    const wires = $('research-wires');

    srcBox.innerHTML = '';
    const sources = (result.sources && result.sources.length)
      ? result.sources.slice(0, 3)
      : [{ title: result.meta?.provider || 'ITACHI', snippet: result.meta?.model || 'Direct answer', url: null }];

    sources.forEach((s, idx) => {
      const card = document.createElement('div');
      card.className = `panel source-card ${idx === 1 && sources.length > 1 ? 'warn' : ''}`;
      card.innerHTML = `<div class="source-card-title"></div><div class="source-card-text"></div>`;
      card.querySelector('.source-card-title').textContent = s.title;
      card.querySelector('.source-card-text').textContent = (s.snippet || '').slice(0, 88);
      if (s.url) card.onclick = () => api.openExternal(s.url);
      srcBox.appendChild(card);
    });

    $('research-q').textContent = result.title || 'ANSWER';
    $('research-attr').textContent = result.attribution || (result.meta?.model || '');
    $('research-body').textContent = result.body || '';
    $('research-foot').textContent = result.files?.length
      ? `Found ${result.files.length} file(s)`
      : sources.length > 1
      ? `${sources.length} sources linked`
      : '';

    stage.hidden = false;
    center.classList.add('has-research');

    // Draw glowing SVG connector wires from source cards -> answer panel
    wires.innerHTML = '';
    const ys = sources.length === 1 ? [140] : sources.length === 2 ? [95, 190] : [55, 140, 225];
    ys.forEach((y, i) => {
      const isDash = i === 1 && sources.length > 1;
      const stroke = isDash ? '#ffb53a' : (state.deepFocus ? '#ffb53a' : '#38c9ff');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', `M 220 ${y} C 248 ${y}, 235 140, 260 140`);
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', stroke);
      path.setAttribute('stroke-width', '1.6');
      if (isDash) path.setAttribute('stroke-dasharray', '4 4');
      wires.appendChild(path);
    });
  }

  function closeResearch() {
    $('research-stage').hidden = true;
    $('center').classList.remove('has-research');
  }

  let noticeTimer = null;
  function showNotice(title, body) {
    $('notice-title').textContent = title || '';
    $('notice-body').textContent = body || '';
    $('notice-line').hidden = false;
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { $('notice-line').hidden = true; }, 6500);
  }

  function speak(text) {
    if (state.settings.ttsEnabled !== 'true' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(String(text || '').slice(0, 320));
      window.speechSynthesis.speak(u);
    } catch { /* ignore */ }
  }

  // Command Execution
  async function runCommand(raw) {
    const text = String(raw || '').trim();
    if (!text) return;
    $('cmd-input').value = '';
    $('cmd-overlay').hidden = true;
    setPhase('deep', 'Thinking…');
    try {
      const res = await api.sendCommand(text);
      if (!res) return;
      state.tasks = res.tasks;
      state.facts = res.facts;
      state.reminders = res.reminders;
      state.approvals = res.approvals;
      state.halted = res.halted;
      $('halt-strip').hidden = !state.halted;
      document.body.classList.toggle('halted', state.halted);
      renderToday();
      renderAccounts();
      renderModalTasks();
      renderModalFacts();

      const r = res.result;
      if (!r) { setPhase('idle'); return; }
      if (r.sound) sounds.play(r.sound, 0.28);
      if (r.scene === 'settings') { openSettings('ai'); setPhase('idle'); return; }
      if (r.scene === 'tasks') { openSettings('tasks'); setPhase('idle'); return; }
      if (r.scene === 'memory') { openSettings('memory'); setPhase('idle'); return; }
      if (r.scene === 'approval' && r.approval) {
        state.currentApproval = r.approval;
        $('approval-text').textContent = r.body;
        $('approval-banner').hidden = false;
        setPhase('warn', 'Needs OK');
        return;
      }
      if (r.scene === 'reading' || r.scene === 'briefing') {
        showResearch(r);
        if (r.body) speak(r.body);
      } else {
        showNotice(r.title, r.body);
        if (r.title && r.tone !== 'warn') speak(r.title);
      }
      setPhase('idle');
    } catch (err) {
      showNotice('Error', err.message);
      setPhase('idle');
    }
  }

  // Voice input
  let recognition = null;
  let listening = false;
  function toggleVoice() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      showNotice('Voice unavailable', 'Use macOS Dictation (Fn twice) or Type (⌘⌥Space).');
      return;
    }
    if (listening && recognition) { recognition.stop(); return; }
    recognition = new SpeechRec();
    recognition.lang = 'en-US';
    recognition.interimResults = true;
    recognition.onstart = () => {
      listening = true;
      $('voice-ring').classList.add('listening');
      $('mic-pill-text').textContent = 'Listening…';
      setPhase('listen', 'Listening…');
      sounds.play('listen', 0.25);
      startMicMeter();
    };
    recognition.onresult = (e) => {
      const txt = Array.from(e.results).map((r) => r[0].transcript).join('');
      if (e.results[e.results.length - 1].isFinal) {
        recognition.stop();
        runCommand(txt);
      }
    };
    recognition.onerror = () => {
      listening = false;
      stopMicMeter();
      $('voice-ring').classList.remove('listening');
      $('mic-pill-text').textContent = 'Microphone closed';
      setPhase('idle');
    };
    recognition.onend = () => {
      listening = false;
      stopMicMeter();
      $('voice-ring').classList.remove('listening');
      $('mic-pill-text').textContent = 'Microphone closed';
      if (!state.halted) setPhase('idle');
    };
    recognition.start();
  }

  // Settings Modal (matching first-steps.jpg!)
  function openSettings(tab = 'start') {
    $('settings-modal').hidden = false;
    switchTab(tab);
    renderSettings();
    renderModalTasks();
    renderModalFacts();
    if (tab === 'history') loadAudit();
    sounds.play('panel', 0.22);
  }
  function switchTab(tab) {
    document.querySelectorAll('.snav').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    document.querySelectorAll('.stab').forEach((p) => p.classList.toggle('active', p.id === `stab-${tab}`));
    if (tab === 'history') loadAudit();
  }

  function renderSettings() {
    const sel = $('set-provider');
    sel.innerHTML = '';
    for (const [id, info] of Object.entries(state.providers || {})) {
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = info.name;
      if (state.settings.provider === id) opt.selected = true;
      sel.appendChild(opt);
    }
    const p = state.settings.provider || 'gemini';
    $('set-model').value = state.settings.model || state.providers[p]?.defaultModel || '';
    $('set-custom-url').value = state.settings.customBaseUrl || 'http://localhost:11434/v1';
    $('custom-url-row').hidden = p !== 'custom';
    $('set-honorific').value = state.settings.honorific || '';
    $('you-honorific').value = state.settings.honorific || '';
    $('you-about').value = state.settings.about || '';
    $('you-city').value = state.settings.city || '';
    $('set-autonomy').value = state.settings.autonomy || 'balanced';
    $('set-sounds').checked = state.settings.soundsEnabled !== 'false';
    $('set-tts').checked = state.settings.ttsEnabled === 'true';
    $('set-motion').checked = state.settings.reducedMotion === 'true';
    const ps = state.secrets?.providers?.[p];
    $('ai-key-status').textContent = ps?.configured ? `Saved (${ps.preview})` : 'Not set';
    $('about-meta').textContent = `v0.9.4 · ${state.system.platform} (${state.system.arch}) · ${state.system.totalMemGb} GB RAM`;
    $('sc-cockpit').textContent = state.shortcuts.cockpit || '⌘⌥H';
    $('sc-type').textContent = state.shortcuts.type || '⌘⌥Space';
    $('sc-talk').textContent = state.shortcuts.talk || '⌘⌥V';
    $('sc-dismiss').textContent = state.shortcuts.dismiss || '⌘⌥X';
    $('voice-hint').textContent = `${state.shortcuts.talk || '⌘⌥V'} to talk, ${state.shortcuts.type || '⌘⌥Space'} to type`;
  }

  function renderModalTasks() {
    const ul = $('modal-task-list');
    ul.innerHTML = '';
    if (!state.tasks.length) { ul.innerHTML = '<li class="smuted">No tasks yet.</li>'; return; }
    for (const t of state.tasks) {
      const li = document.createElement('li');
      if (t.status === 'done') li.className = 'done';
      const s = document.createElement('span');
      s.textContent = t.title;
      const b = document.createElement('div');
      b.style.display = 'flex';
      b.style.gap = '10px';
      const done = document.createElement('button');
      done.className = 'slink';
      done.textContent = t.status === 'done' ? 'Reopen' : 'Done';
      done.onclick = async () => {
        state.tasks = t.status === 'done' ? await api.reopenTask(t.id) : await api.completeTask(t.id);
        renderModalTasks();
        renderToday();
      };
      const del = document.createElement('button');
      del.className = 'slink';
      del.style.color = '#7d8790';
      del.textContent = 'Delete';
      del.onclick = async () => {
        state.tasks = await api.deleteTask(t.id);
        renderModalTasks();
        renderToday();
      };
      b.append(done, del);
      li.append(s, b);
      ul.appendChild(li);
    }
  }

  function renderModalFacts() {
    const ul = $('modal-fact-list');
    ul.innerHTML = '';
    if (!state.facts.length) { ul.innerHTML = '<li class="smuted">Memory is empty.</li>'; return; }
    for (const f of state.facts) {
      const li = document.createElement('li');
      const s = document.createElement('span');
      s.textContent = f.value;
      const del = document.createElement('button');
      del.className = 'slink';
      del.textContent = 'Forget';
      del.onclick = async () => {
        state.facts = await api.forgetFact(f.id);
        renderModalFacts();
      };
      li.append(s, del);
      ul.appendChild(li);
    }
  }

  async function loadAudit() {
    const { entries, integrity } = await api.getAudit();
    $('chain-status').textContent = integrity.valid
      ? `Audit chain verified (${integrity.count} entries)`
      : `Chain broken at #${integrity.brokenAt}`;
    const ul = $('modal-audit-list');
    ul.innerHTML = '';
    for (const e of entries) {
      const li = document.createElement('li');
      const left = document.createElement('span');
      left.textContent = `${e.objective || e.capability} (${e.phase})`;
      const right = document.createElement('span');
      right.className = 'smuted';
      right.textContent = e.hash.slice(0, 8);
      li.append(left, right);
      ul.appendChild(li);
    }
  }

  // Wire UI Events
  document.querySelectorAll('.panel-x[data-close]').forEach((b) => {
    b.onclick = () => { $(b.dataset.close).hidden = true; };
  });
  $('btn-close-research').onclick = closeResearch;
  $('notice-x').onclick = () => { $('notice-line').hidden = true; };
  $('btn-fs').onclick = () => api.toggleFullscreen();
  $('btn-min').onclick = () => api.minimizeWindow();
  $('btn-hide').onclick = () => api.hideWindow();
  $('pill-mic').onclick = toggleVoice;
  $('voice-ring').onclick = toggleVoice;
  $('pill-core').onclick = () => openSettings('ai');

  $('cmd-send').onclick = () => runCommand($('cmd-input').value);
  $('cmd-close').onclick = () => { $('cmd-overlay').hidden = true; };
  $('cmd-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); runCommand($('cmd-input').value); }
    if (e.key === 'Escape') $('cmd-overlay').hidden = true;
  });

  // Dock buttons
  document.querySelectorAll('.dock-btn').forEach((btn) => {
    btn.onclick = () => {
      const act = btn.dataset.act;
      if (act === 'talk') toggleVoice();
      else if (act === 'type') { $('cmd-overlay').hidden = false; $('cmd-input').focus(); }
      else if (act === 'today') { $('panel-today').hidden = !$('panel-today').hidden; btn.classList.toggle('active', !$('panel-today').hidden); }
      else if (act === 'system') {
        const show = $('panel-system').hidden;
        $('panel-system').hidden = !show;
        $('panel-cores').hidden = !show;
        btn.classList.toggle('active', show);
      }
      else if (act === 'storage') { $('panel-storage').hidden = !$('panel-storage').hidden; btn.classList.toggle('active', !$('panel-storage').hidden); }
      else if (act === 'accounts') { $('panel-accounts').hidden = !$('panel-accounts').hidden; btn.classList.toggle('active', !$('panel-accounts').hidden); }
      else if (act === 'deep') setDeepFocus(!state.deepFocus);
      else if (act === 'controls') openSettings(hasActiveAI() ? 'ai' : 'start');
      else if (act === 'close') api.hideWindow();
    };
  });

  // Approval / Halt
  async function resolveApproval(approved) {
    if (!state.currentApproval) return;
    const res = await api.decideApproval(state.currentApproval.id, approved);
    state.currentApproval = null;
    $('approval-banner').hidden = true;
    showNotice(approved ? 'Approved' : 'Denied', res.message);
    setPhase('idle');
  }
  $('approval-allow-btn').onclick = () => resolveApproval(true);
  $('approval-deny-btn').onclick = () => resolveApproval(false);
  $('approval-deny').onclick = () => resolveApproval(false);
  $('btn-resume').onclick = async () => {
    const res = await api.resumeGuardian();
    state.halted = res.halted;
    $('halt-strip').hidden = true;
    document.body.classList.remove('halted');
    renderAccounts();
    setPhase('idle');
  };
  $('btn-stop').onclick = async () => {
    const res = await api.emergencyStop();
    state.halted = res.halted;
    $('halt-strip').hidden = false;
    $('settings-modal').hidden = true;
    document.body.classList.add('halted');
    setPhase('halted', 'Halted');
  };

  // Settings modal events
  $('settings-close').onclick = () => { $('settings-modal').hidden = true; };
  document.querySelectorAll('.snav').forEach((b) => { b.onclick = () => switchTab(b.dataset.tab); });
  $('goto-ai-tab').onclick = () => switchTab('ai');
  $('quick-gemini-link').onclick = (e) => { e.preventDefault(); api.openExternal('https://aistudio.google.com/apikey'); };
  $('start-save-key').onclick = async () => {
    const key = $('start-gemini-key').value.trim();
    if (!key) return;
    const res = await api.setApiKey('gemini', key);
    state.settings = await api.setSetting('provider', 'gemini');
    state.secrets = res.status;
    $('start-gemini-key').value = '';
    $('start-key-note').textContent = res.encrypted ? 'Saved securely in macOS Keychain.' : 'Saved.';
    sounds.play('done', 0.25);
    renderAccounts();
    renderSettings();
  };
  $('set-provider').onchange = async (e) => {
    const p = e.target.value;
    state.settings = await api.setSetting('provider', p);
    state.settings = await api.setSetting('model', state.providers[p]?.defaultModel || '');
    renderSettings();
    renderAccounts();
  };
  $('set-model').onchange = async (e) => { state.settings = await api.setSetting('model', e.target.value.trim()); };
  $('set-custom-url').onchange = async (e) => { state.settings = await api.setSetting('customBaseUrl', e.target.value.trim()); };
  $('set-honorific').onchange = async (e) => { state.settings = await api.setSetting('honorific', e.target.value.trim()); };
  $('you-honorific').onchange = async (e) => { state.settings = await api.setSetting('honorific', e.target.value.trim()); };
  $('you-about').onchange = async (e) => { state.settings = await api.setSetting('about', e.target.value.trim()); };
  $('you-city').onchange = async (e) => { state.settings = await api.setSetting('city', e.target.value.trim()); };
  $('btn-open-data').onclick = () => api.openDataDir();
  $('btn-remove-key').onclick = async () => {
    const p = $('set-provider').value;
    const res = await api.setApiKey(p, '');
    state.secrets = res.status;
    $('ai-test-result').textContent = 'Key removed.';
    renderSettings();
    renderAccounts();
  };
  $('btn-show-models').onclick = async () => {
    const box = $('models-picker');
    box.hidden = false;
    box.textContent = 'Loading models…';
    try {
      const p = $('set-provider').value;
      const res = await api.listModels({ provider: p, customBaseUrl: $('set-custom-url').value.trim() });
      box.innerHTML = '';
      if (!res.models || !res.models.length) {
        box.textContent = 'No models returned.';
        return;
      }
      for (const m of res.models) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `model-chip ${$('set-model').value === m ? 'active' : ''}`;
        chip.textContent = m;
        chip.onclick = async () => {
          $('set-model').value = m;
          state.settings = await api.setSetting('model', m);
          box.hidden = true;
          sounds.play('tick', 0.2);
          renderSettings();
        };
        box.appendChild(chip);
      }
    } catch (err) {
      box.textContent = `Could not list models: ${err.message}`;
    }
  };
  $('set-autonomy').onchange = async (e) => { state.settings = await api.setSetting('autonomy', e.target.value); renderAccounts(); };
  $('set-sounds').onchange = async (e) => {
    state.settings = await api.setSetting('soundsEnabled', e.target.checked ? 'true' : 'false');
    sounds.setEnabled(e.target.checked);
  };
  $('set-tts').onchange = async (e) => { state.settings = await api.setSetting('ttsEnabled', e.target.checked ? 'true' : 'false'); };
  $('set-motion').onchange = async (e) => {
    state.settings = await api.setSetting('reducedMotion', e.target.checked ? 'true' : 'false');
    oculus.setReducedMotion(e.target.checked);
  };
  $('btn-save-key').onclick = async () => {
    const p = $('set-provider').value;
    const key = $('set-apikey').value.trim();
    const res = await api.setApiKey(p, key);
    state.secrets = res.status;
    $('set-apikey').value = '';
    $('ai-test-result').textContent = res.saved ? (res.encrypted ? 'Saved in macOS Keychain.' : 'Saved.') : 'Cleared.';
    sounds.play('done', 0.25);
    renderSettings();
    renderAccounts();
  };
  $('btn-test-ai').onclick = async () => {
    $('ai-test-result').textContent = 'Testing…';
    try {
      const res = await api.testAI({ provider: $('set-provider').value, model: $('set-model').value.trim(), customBaseUrl: $('set-custom-url').value.trim() });
      $('ai-test-result').textContent = `Connected (${res.latencyMs} ms)`;
      sounds.play('done', 0.25);
    } catch (err) {
      $('ai-test-result').textContent = err.message;
      sounds.play('warning', 0.25);
    }
  };
  $('task-form').onsubmit = async (e) => {
    e.preventDefault();
    const title = $('task-input').value.trim();
    if (!title) return;
    const dueVal = $('task-due').value;
    state.tasks = await api.addTask({ title, dueAt: dueVal ? new Date(dueVal).getTime() : null });
    $('task-input').value = '';
    $('task-due').value = '';
    renderModalTasks();
    renderToday();
    sounds.play('done', 0.22);
  };
  $('fact-form').onsubmit = async (e) => {
    e.preventDefault();
    const value = $('fact-value').value.trim();
    if (!value) return;
    state.facts = await api.addFact({ subject: 'owner', key: 'note', value });
    $('fact-value').value = '';
    renderModalFacts();
    sounds.play('done', 0.22);
  };

  // Push events from main process
  api.onEvent((evt) => {
    if (evt.type === 'telemetry') renderTelemetry(evt.telemetry);
    else if (evt.type === 'phase') setPhase(evt.phase, evt.label);
    else if (evt.type === 'focus') {
      if (evt.mode === 'command') { $('cmd-overlay').hidden = false; $('cmd-input').focus(); }
      else if (evt.mode === 'voice') toggleVoice();
      else if (evt.mode === 'settings') openSettings('ai');
    } else if (evt.type === 'dismiss') {
      closeResearch();
      $('cmd-overlay').hidden = true;
      $('settings-modal').hidden = true;
      sounds.play('dismiss', 0.2);
    } else if (evt.type === 'halted') {
      state.halted = true;
      $('halt-strip').hidden = false;
      document.body.classList.add('halted');
      setPhase('halted', 'Halted');
    } else if (evt.type === 'reminder') {
      sounds.play('wake', 0.32);
      showNotice('Reminder', evt.reminder.text);
    }
  });

  // Boot!
  initBars();
  updateClock();
  setInterval(updateClock, 10000);

  const boot = await api.getBootstrap();
  state = { ...state, ...boot };
  if (state.system && !state.system.isMac) document.body.classList.add('non-mac');
  sounds.setEnabled(state.settings.soundsEnabled !== 'false');
  oculus.setReducedMotion(state.settings.reducedMotion === 'true');
  renderToday();
  renderAccounts();
  renderSettings();
  sounds.play('startup', 0.24);

  const initialTel = await api.getTelemetry();
  renderTelemetry(initialTel);

  // Subtle mouse parallax lean (matching Hud.cs!) & click-to-skip boot assembly
  window.addEventListener('mousemove', (e) => {
    const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    const ny = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
    oculus.setLean(nx, ny);
  });
  window.addEventListener('mousedown', () => oculus.skipBoot(), { once: true });

  // Live microphone audio level meter (Web Audio AnalyserNode) driving Oculus & wave
  let audioCtx = null;
  let micRaf = null;
  let micStream = null;
  async function startMicMeter() {
    try {
      if (!navigator.mediaDevices?.getUserMedia) return;
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const src = audioCtx.createMediaStreamSource(micStream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (!listening) return;
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        const avg = Math.min(1, (sum / data.length) / 110);
        oculus.setMicLevel(avg);
        const bars = $('voice-wave').children;
        for (let i = 0; i < bars.length; i++) {
          const v = (data[i % data.length] || 0) / 255;
          bars[i].style.height = `${2 + Math.round(v * 20)}px`;
          bars[i].style.opacity = `${0.4 + v * 0.6}`;
        }
        micRaf = requestAnimationFrame(tick);
      };
      micRaf = requestAnimationFrame(tick);
    } catch {
      // ignore mic permission errors in meter
    }
  }
  function stopMicMeter() {
    if (micRaf) cancelAnimationFrame(micRaf);
    micRaf = null;
    if (micStream) { micStream.getTracks().forEach((t) => t.stop()); micStream = null; }
    if (audioCtx) { audioCtx.close().catch(() => {}); audioCtx = null; }
  }

  // Keyboard shortcut inside cockpit for Cmd/Ctrl+K type bar
  window.addEventListener('keydown', (e) => {
    oculus.skipBoot();
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      $('cmd-overlay').hidden = false;
      $('cmd-input').focus();
    }
    if (e.key === 'Escape') {
      $('cmd-overlay').hidden = true;
      $('settings-modal').hidden = true;
    }
  });
})();
