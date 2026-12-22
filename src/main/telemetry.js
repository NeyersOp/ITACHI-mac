const os = require('os');
const { execFile } = require('child_process');

let prevCpuSnapshot = null;
let lastDiskCheck = 0;
let cachedDrives = [];

function snapshotCpus() {
  return os.cpus().map((c) => {
    const t = c.times;
    const total = t.user + t.nice + t.sys + t.idle + t.irq;
    return { idle: t.idle, total };
  });
}

function computeCpuLoads() {
  const cur = snapshotCpus();
  if (!prevCpuSnapshot || prevCpuSnapshot.length !== cur.length) {
    prevCpuSnapshot = cur;
    return { overall: 0, cores: cur.map(() => 0), threads: cur.length };
  }
  let idleSum = 0;
  let totalSum = 0;
  const cores = cur.map((c, i) => {
    const p = prevCpuSnapshot[i];
    const dIdle = Math.max(0, c.idle - p.idle);
    const dTotal = Math.max(1, c.total - p.total);
    idleSum += dIdle;
    totalSum += dTotal;
    return Math.round(Math.max(0, Math.min(100, (1 - dIdle / dTotal) * 100)));
  });
  prevCpuSnapshot = cur;
  const overall = Math.round(Math.max(0, Math.min(100, (1 - idleSum / Math.max(1, totalSum)) * 100)));
  return { overall, cores, threads: cur.length };
}

function runCmd(bin, args, timeout = 3500) {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout, maxBuffer: 512 * 1024 }, (err, stdout) => {
      if (err) return resolve('');
      resolve(String(stdout || ''));
    });
  });
}

async function fetchDrives() {
  const now = Date.now();
  if (cachedDrives.length && now - lastDiskCheck < 25000) {
    return cachedDrives;
  }
  lastDiskCheck = now;

  if (process.platform === 'darwin' || process.platform === 'linux') {
    const out = await runCmd('df', ['-Pk']);
    const lines = out.split('\n').slice(1);
    const seen = new Set();
    const drives = [];
    for (const line of lines) {
      const parts = line.trim().split(/\s+/);
      if (parts.length < 6) continue;
      const [fsName, totalKbStr, usedKbStr, availKbStr, , mount] = parts;
      if (!fsName.startsWith('/dev/')) continue;
      if (mount.startsWith('/System/Volumes/') && mount !== '/System/Volumes/Data') continue;
      const totalGb = Number(totalKbStr) / (1024 * 1024);
      const availGb = Number(availKbStr) / (1024 * 1024);
      const usedGb = Number(usedKbStr) / (1024 * 1024);
      if (!Number.isFinite(totalGb) || totalGb < 1) continue;
      const label = mount === '/' || mount === '/System/Volumes/Data'
        ? 'HD'
        : mount.split('/').filter(Boolean).pop().slice(0, 6).toUpperCase();
      if (seen.has(label)) continue;
      seen.add(label);
      const freePct = Math.round((availGb / totalGb) * 100);
      drives.push({
        label,
        mount,
        totalGb: Math.round(totalGb),
        usedGb: Math.round(usedGb),
        freeGb: Math.round(availGb * 10) / 10,
        usedPct: Math.round(Math.max(0, Math.min(100, (usedGb / totalGb) * 100))),
        low: freePct < 15 || availGb < 12,
      });
    }
    if (drives.length) {
      cachedDrives = drives.slice(0, 6);
      return cachedDrives;
    }
  } else if (process.platform === 'win32') {
    const out = await runCmd('powershell', [
      '-NoProfile',
      '-Command',
      'Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Used -gt 0 -or $_.Free -gt 0 } | ForEach-Object { "$($_.Name)|$([math]::Round($_.Free/1GB,1))|$([math]::Round(($_.Used+$_.Free)/1GB,1))" }',
    ]);
    const drives = [];
    for (const line of out.split(/\r?\n/)) {
      const [name, freeStr, totalStr] = line.trim().split('|');
      const freeGb = Number(freeStr);
      const totalGb = Number(totalStr);
      if (!name || !totalGb) continue;
      const usedPct = Math.round(Math.max(0, Math.min(100, ((totalGb - freeGb) / totalGb) * 100)));
      drives.push({
        label: name,
        mount: `${name}:\\`,
        totalGb: Math.round(totalGb),
        usedGb: Math.round(totalGb - freeGb),
        freeGb,
        usedPct,
        low: freeGb < 12 || usedPct > 86,
      });
    }
    if (drives.length) {
      cachedDrives = drives.slice(0, 6);
      return cachedDrives;
    }
  }

  return cachedDrives;
}

async function getTelemetry() {
  const cpu = computeCpuLoads();
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const memPct = Math.round(Math.max(0, Math.min(100, ((totalMem - freeMem) / totalMem) * 100)));
  const drives = await fetchDrives();
  const totalFreeGb = Math.round(drives.reduce((acc, d) => acc + (d.freeGb || 0), 0));

  return {
    at: Date.now(),
    cpuPct: cpu.overall,
    cores: cpu.cores,
    threads: cpu.threads,
    memPct,
    totalMemGb: Math.round((totalMem / (1024 ** 3)) * 10) / 10,
    usedMemGb: Math.round(((totalMem - freeMem) / (1024 ** 3)) * 10) / 10,
    drives,
    primaryDrive: drives[0] || null,
    totalFreeGb,
    uptimeMin: Math.round(os.uptime() / 60),
    loadAvg: Math.round((os.loadavg()[0] || 0) * 100) / 100,
    platform: process.platform,
    arch: process.arch,
    hostname: os.hostname(),
  };
}

module.exports = { getTelemetry, computeCpuLoads };
