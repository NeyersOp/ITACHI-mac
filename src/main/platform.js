const { execFile } = require('child_process');
const path = require('path');
const os = require('os');
const fs = require('fs');

function runCmd(bin, args, timeout = 8000) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const msg = (stderr || err.message || 'Command failed').trim();
        reject(new Error(msg));
        return;
      }
      resolve(String(stdout || '').trim());
    });
  });
}

function escapeAppleScriptString(str) {
  return String(str || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

const isMac = process.platform === 'darwin';
const isWin = process.platform === 'win32';

/**
 * macOS native system controls (AppleScript, open, mdfind, screencapture, pmset),
 * with safe cross-platform fallbacks so the app also runs cleanly when previewed on Windows.
 */
async function openApp(appName) {
  const clean = String(appName || '').trim();
  if (!clean) throw new Error('App name is required.');
  if (isMac) {
    await runCmd('open', ['-a', clean]);
    return { ok: true, message: `Opened ${clean}.` };
  }
  if (isWin) {
    await runCmd('cmd', ['/c', 'start', '', clean]);
    return { ok: true, message: `Opened ${clean} (Windows preview).` };
  }
  return { ok: false, message: `App launching is configured for macOS (${clean}).` };
}

async function openUrl(urlStr) {
  let u = String(urlStr || '').trim();
  if (!u) throw new Error('URL is required.');
  if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
  const parsed = new URL(u);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http and https URLs are allowed.');
  }
  if (isMac) {
    await runCmd('open', [parsed.toString()]);
    return { ok: true, message: `Opened ${parsed.hostname}.`, url: parsed.toString() };
  }
  if (isWin) {
    await runCmd('cmd', ['/c', 'start', '', parsed.toString()]);
    return { ok: true, message: `Opened ${parsed.hostname}.`, url: parsed.toString() };
  }
  return { ok: false, message: `Open URL unavailable on ${process.platform}.` };
}

async function openFile(filePath) {
  const clean = String(filePath || '').trim();
  if (!clean) throw new Error('File path is required.');
  if (isMac) {
    await runCmd('open', [clean]);
    return { ok: true, message: `Opened ${path.basename(clean)}.` };
  }
  if (isWin) {
    await runCmd('cmd', ['/c', 'start', '', clean]);
    return { ok: true, message: `Opened ${path.basename(clean)}.` };
  }
  return { ok: false, message: 'Unsupported platform.' };
}

async function findFiles(query, limit = 12) {
  const clean = String(query || '').trim();
  if (!clean) return [];
  if (isMac) {
    const out = await runCmd('mdfind', ['-name', clean], 7000);
    return out
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, limit)
      .map((p) => ({ name: path.basename(p), path: p }));
  }
  // Safe fallback for Windows/Linux preview: check Desktop & Documents shallowly
  const dirs = [path.join(os.homedir(), 'Desktop'), path.join(os.homedir(), 'Documents'), path.join(os.homedir(), 'Downloads')];
  const needle = clean.toLowerCase();
  const found = [];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    try {
      for (const entry of fs.readdirSync(dir)) {
        if (entry.toLowerCase().includes(needle)) {
          found.push({ name: entry, path: path.join(dir, entry) });
          if (found.length >= limit) return found;
        }
      }
    } catch {
      // skip unreadable folders
    }
  }
  return found;
}

async function setVolume(level) {
  const clamped = Math.max(0, Math.min(100, Math.round(Number(level))));
  if (Number.isNaN(clamped)) throw new Error('Volume must be a number between 0 and 100.');
  if (isMac) {
    await runCmd('osascript', ['-e', `set volume output volume ${clamped}`]);
    return { ok: true, message: `Volume set to ${clamped}%.` };
  }
  return { ok: true, message: `Volume control targets macOS (requested ${clamped}%).`, simulated: true };
}

async function mediaControl(action) {
  const act = String(action || '').toLowerCase();
  if (isMac) {
    const scriptMap = {
      pause: 'tell application "System Events" to key code 49',
      play: 'tell application "Music" to playpause',
      playpause: 'if application "Spotify" is running then tell application "Spotify" to playpause\nif application "Music" is running then tell application "Music" to playpause',
      next: 'if application "Spotify" is running then tell application "Spotify" to next track\nif application "Music" is running then tell application "Music" to next track',
      prev: 'if application "Spotify" is running then tell application "Spotify" to previous track\nif application "Music" is running then tell application "Music" to previous track',
      mute: 'set volume with output muted',
      unmute: 'set volume without output muted',
    };
    const script = scriptMap[act];
    if (!script) throw new Error(`Unsupported media command: ${act}`);
    await runCmd('osascript', ['-e', script]);
    return { ok: true, message: `Media command "${act}" sent.` };
  }
  return { ok: true, message: `Media control (${act}) targets macOS.`, simulated: true };
}

async function toggleDarkMode() {
  if (isMac) {
    const out = await runCmd('osascript', [
      '-e',
      'tell application "System Events" to tell appearance preferences to set dark mode to not dark mode',
      '-e',
      'tell application "System Events" to tell appearance preferences to return dark mode',
    ]);
    return { ok: true, message: `macOS Dark Mode is now ${out === 'true' ? 'on' : 'off'}.` };
  }
  return { ok: true, message: 'Dark Mode toggle targets macOS.', simulated: true };
}

async function lockScreen() {
  if (isMac) {
    await runCmd('pmset', ['displaysleepnow']);
    return { ok: true, message: 'Locked display.' };
  }
  return { ok: true, message: 'Screen lock targets macOS.', simulated: true };
}

async function takeScreenshot() {
  const dir = path.join(os.homedir(), 'Desktop');
  const file = path.join(dir, `ITACHI-capture-${new Date().toISOString().replace(/[:.]/g, '-')}.png`);
  if (isMac) {
    await runCmd('screencapture', ['-x', file]);
    return { ok: true, message: `Saved screenshot to ${file}.`, path: file };
  }
  return { ok: true, message: `Screenshot targets macOS (${path.basename(file)}).`, simulated: true };
}

async function quitApp(appName) {
  const clean = String(appName || '').trim();
  if (!clean) throw new Error('App name is required.');
  if (isMac) {
    await runCmd('osascript', ['-e', `tell application "${escapeAppleScriptString(clean)}" to quit`]);
    return { ok: true, message: `Quit ${clean}.` };
  }
  return { ok: true, message: `Quit app (${clean}) targets macOS.`, simulated: true };
}

async function systemSleep() {
  if (isMac) {
    await runCmd('osascript', ['-e', 'tell application "System Events" to sleep']);
    return { ok: true, message: 'Putting your Mac to sleep.' };
  }
  return { ok: true, message: 'Sleep targets macOS.', simulated: true };
}

function systemInfo() {
  return {
    platform: process.platform,
    arch: process.arch,
    hostname: os.hostname(),
    username: os.userInfo().username,
    totalMemGb: Math.round((os.totalmem() / (1024 ** 3)) * 10) / 10,
    freeMemGb: Math.round((os.freemem() / (1024 ** 3)) * 10) / 10,
    uptimeMin: Math.round(os.uptime() / 60),
    isMac,
  };
}

module.exports = {
  openApp,
  openUrl,
  openFile,
  findFiles,
  setVolume,
  mediaControl,
  toggleDarkMode,
  lockScreen,
  takeScreenshot,
  quitApp,
  systemSleep,
  systemInfo,
};
