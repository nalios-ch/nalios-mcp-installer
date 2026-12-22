'use strict';
// Outils systeme : recherche d'executables, lancement de commandes, installation de
// uv / Python / Gemini CLI, pre-installation et verification du serveur MCP.
const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const { realDirs } = require('./paths');

const IS_WIN = process.platform === 'win32';
const MCP_PACKAGE = 'mcp-server-odoo@0.9.0';
const PYTHON_VERSION = '3.12';

// ---------- PATH ----------

// Apres une installation (winget, npm), le PATH du processus n'est pas a jour :
// on relit les PATH machine + utilisateur depuis le registre.
function refreshPath() {
  if (!IS_WIN) return;
  try {
    const ps = "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')";
    const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8', windowsHide: true });
    if (out.trim()) process.env.Path = process.env.PATH = `${out.trim()};${process.env.PATH || ''}`;
  } catch (_) { /* on garde le PATH courant */ }
}

function isFile(p) {
  try { return fs.statSync(p).isFile(); } catch (_) { return false; }
}

// onlyDirs : cherche uniquement dans ces dossiers, sans le PATH.
function which(name, extraDirs = [], onlyDirs = null) {
  const dirs = (onlyDirs || [...(process.env.PATH || process.env.Path || '').split(path.delimiter), ...extraDirs]).filter(Boolean);
  const exts = IS_WIN ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const d of dirs) {
    for (const e of exts) {
      const p = path.join(d.replace(/^"|"$/g, ''), name + e);
      if (isFile(p)) return p;
    }
  }
  return null;
}

function listDirs(parent, prefix) {
  try {
    return fs.readdirSync(parent, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name.toLowerCase().startsWith(prefix.toLowerCase()))
      .map((d) => path.join(parent, d.name));
  } catch (_) { return []; }
}

function findUvx() {
  const { home, localAppData } = realDirs();
  const exe = IS_WIN ? 'uvx.exe' : 'uvx';
  const fromPath = which('uvx', [path.join(home, '.local', 'bin')]);
  if (fromPath) return fromPath;
  const candidates = IS_WIN
    ? [
        path.join(home, '.local', 'bin', exe),
        path.join(localAppData, 'uv', 'bin', exe),
        path.join(localAppData, 'Microsoft', 'WinGet', 'Links', exe),
        // uv installe par winget : le dossier Packages n'est dans le PATH qu'apres une nouvelle session
        ...listDirs(path.join(localAppData, 'Microsoft', 'WinGet', 'Packages'), 'astral-sh.uv_').map((d) => path.join(d, exe)),
      ]
    : [path.join(home, '.local', 'bin', exe), path.join(home, '.cargo', 'bin', exe), '/opt/homebrew/bin/uvx', '/usr/local/bin/uvx'];
  return candidates.find(isFile) || null;
}

function findNpm() {
  if (IS_WIN) {
    return which('npm', [path.join(process.env.ProgramFiles || 'C:\\Program Files', 'nodejs')]);
  }
  return which('npm', ['/opt/homebrew/bin', '/usr/local/bin']);
}

function findGemini() {
  const { appData } = realDirs();
  return which('gemini', IS_WIN ? [path.join(appData, 'npm')] : ['/opt/homebrew/bin', '/usr/local/bin']);
}

// VS Code pose un faux "copilot" dans le PATH (copilot-shim) qui propose seulement d'installer
// la CLI : il ne compte pas comme une installation.
function findCopilotCli() {
  const { appData, home } = realDirs();
  const extra = IS_WIN ? [path.join(appData, 'npm')] : ['/opt/homebrew/bin', '/usr/local/bin', path.join(home, '.local', 'bin')];
  const dirs = [...(process.env.PATH || process.env.Path || '').split(path.delimiter), ...extra]
    .map((d) => d.replace(/^"|"$/g, ''))
    .filter((d) => d && !/copilot-shim|copilotCli/i.test(d));
  return which('copilot', [], dirs);
}

function findVsCode() {
  const { localAppData, home } = realDirs();
  if (IS_WIN) {
    return [
      path.join(localAppData, 'Programs', 'Microsoft VS Code', 'Code.exe'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft VS Code', 'Code.exe'),
    ].find(isFile) || null;
  }
  const app = path.join('Visual Studio Code.app', 'Contents', 'MacOS');
  return [path.join('/Applications', app), path.join(home, 'Applications', app)].find((p) => fs.existsSync(p)) || which('code');
}

function findClaudeCli() {
  const { home } = realDirs();
  return which('claude', [path.join(home, '.local', 'bin')]);
}

// ---------- Lancement de commandes ----------

function quoteWin(a) {
  return /[\s"&|<>^]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a;
}

// Lance une commande, renvoie { code, out } (stdout + stderr fusionnes). onLine recoit chaque ligne.
function run(cmd, args, { env, onLine, timeoutMs = 15 * 60 * 1000, input } = {}) {
  return new Promise((resolve) => {
    let child;
    const opts = { env: { ...process.env, ...(env || {}) }, windowsHide: true };
    if (IS_WIN && /\.(cmd|bat)$/i.test(cmd)) {
      child = spawn('cmd.exe', ['/d', '/s', '/c', `"${[quoteWin(cmd), ...args.map(quoteWin)].join(' ')}"`], { ...opts, windowsVerbatimArguments: true });
    } else {
      child = spawn(cmd, args, opts);
    }
    let out = '';
    let buf = '';
    const push = (chunk) => {
      const s = chunk.toString();
      out += s;
      buf += s;
      const lines = buf.split(/\r?\n|\r/);
      buf = lines.pop();
      for (const l of lines) if (l.trim() && onLine) onLine(l);
    };
    child.stdout.on('data', push);
    child.stderr.on('data', push);
    if (input) child.stdin.end(input); else child.stdin.end();
    const timer = setTimeout(() => { out += '\n[timeout]'; child.kill(); }, timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out: out + `\n${e.message}` }); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (buf.trim() && onLine) onLine(buf);
      resolve({ code, out });
    });
  });
}

// ---------- Installations ----------

const WINGET_FLAGS = ['-e', '--silent', '--accept-package-agreements', '--accept-source-agreements'];

async function installUv(log) {
  if (IS_WIN) {
    const winget = which('winget');
    if (winget) {
      log('Installation de uv via winget...');
      const r = await run(winget, ['install', 'astral-sh.uv', ...WINGET_FLAGS], { onLine: log });
      refreshPath();
      if (findUvx()) return true;
      if (r.code !== 0) log('winget a échoué, essai avec l\'installeur officiel astral.sh...');
    }
    await run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'ByPass', '-Command', 'irm https://astral.sh/uv/install.ps1 | iex'], { onLine: log });
    refreshPath();
    return !!findUvx();
  }
  log('Installation de uv via astral.sh...');
  await run('/bin/sh', ['-c', 'curl -LsSf https://astral.sh/uv/install.sh | sh'], { onLine: log });
  return !!findUvx();
}

// Python depuis python.org (via winget) : contourne les reseaux qui bloquent le telechargement
// de Python par uv depuis GitHub. Sans pip (uv n'en a pas besoin, et l'etape pip est lente).
async function installPythonFromPythonOrg(log) {
  if (!IS_WIN) return false;
  const winget = which('winget');
  if (!winget) { log('winget indisponible : impossible d\'installer Python automatiquement.'); return false; }
  log('Installation de Python 3.12 depuis python.org (via winget)...');
  const r = await run(winget, ['install', 'Python.Python.3.12', ...WINGET_FLAGS,
    '--override', '/quiet InstallAllUsers=0 Include_pip=0 Include_test=0 PrependPath=1'], { onLine: log });
  refreshPath();
  return r.code === 0 || /already installed|deja installe|déjà installé/i.test(r.out);
}

async function installGeminiCli(log) {
  if (findGemini()) return { ok: true, already: true };
  let npm = findNpm();
  if (!npm && IS_WIN) {
    const winget = which('winget');
    if (winget) {
      log('Node.js absent : installation de Node.js LTS via winget (une validation Windows peut apparaitre)...');
      await run(winget, ['install', 'OpenJS.NodeJS.LTS', ...WINGET_FLAGS], { onLine: log });
      refreshPath();
      npm = findNpm();
    }
  }
  if (!IS_WIN && !npm) {
    const brew = which('brew', ['/opt/homebrew/bin', '/usr/local/bin']);
    if (brew) {
      log('Installation de Gemini CLI via Homebrew...');
      await run(brew, ['install', 'gemini-cli'], { onLine: log });
      return { ok: !!findGemini() };
    }
  }
  if (!npm) return { ok: false, reason: 'Node.js introuvable. Installez Node.js LTS depuis https://nodejs.org puis réessayez.' };
  log('Installation de Gemini CLI via npm...');
  await run(npm, ['install', '-g', '@google/gemini-cli'], { onLine: log });
  refreshPath();
  return { ok: !!findGemini(), reason: findGemini() ? null : 'npm install -g @google/gemini-cli a échoué (voir le journal).' };
}

// ---------- Pre-installation du serveur ----------

function baseUvEnv() {
  return { UV_LINK_MODE: 'copy', UV_HTTP_TIMEOUT: '300', UV_SYSTEM_CERTS: 'true' };
}

function classifyUvFailure(out) {
  if (/UnknownIssuer|invalid peer certificate|certificate verify failed/i.test(out)) return 'certificate';
  if (/os error 32|being used by another process|utilis[ée] par un autre processus/i.test(out)) return 'file-lock';
  if (/python-build-standalone|Failed to download .*cpython|Failed to extract archive|No interpreter found|No download found/i.test(out)) return 'python-download';
  if (/os error 10054|connection reset|Connect|timed out|error sending request/i.test(out)) return 'network';
  return 'unknown';
}

// Telecharge Python + mcp-server-odoo dans le cache uv, pour que l'outil IA n'ait rien a installer
// au lancement. Essaie plusieurs strategies selon l'erreur rencontree.
async function preinstallServer(uvx, log, { allowPythonInstall = true, sandbox = false } = {}) {
  const env = baseUvEnv();
  const { localAppData } = realDirs();
  const tried = new Set();
  for (let attempt = 1; attempt <= 6; attempt++) {
    log(`Pre-installation de ${MCP_PACKAGE} (tentative ${attempt})...`);
    const r = await run(uvx, ['--python', PYTHON_VERSION, MCP_PACKAGE, '--help'], { env, onLine: log });
    if (r.code === 0 && /usage: mcp-server-odoo/i.test(r.out)) return { ok: true, env };
    const kind = classifyUvFailure(r.out);
    log(`Echec detecte : ${kind}`);
    if (kind === 'certificate' && !tried.has('native-tls')) {
      tried.add('native-tls');
      log('Inspection HTTPS detectee : nouvel essai avec les certificats Windows (ancienne option uv).');
      env.UV_NATIVE_TLS = 'true';
      continue;
    }
    if (kind === 'file-lock' && attempt <= 4) {
      log('Fichier verrouille (pywin32) : purge du cache de build et nouvel essai.');
      try { fs.rmSync(path.join(localAppData, 'uv', 'cache', 'builds-v0'), { recursive: true, force: true }); } catch (_) {}
      await new Promise((res) => setTimeout(res, 2000));
      continue;
    }
    if ((kind === 'python-download' || kind === 'network') && !tried.has('system-python')) {
      tried.add('system-python');
      if (!allowPythonInstall || sandbox) {
        log(sandbox ? 'Mode test : installation de Python ignorée.' : 'Installation de Python non autorisée.');
        return { ok: false, kind, out: r.out };
      }
      log('Le téléchargement de Python par uv échoue : bascule sur Python de python.org.');
      if (!(await installPythonFromPythonOrg(log))) return { ok: false, kind, out: r.out };
      env.UV_PYTHON_DOWNLOADS = 'never';
      continue;
    }
    return { ok: false, kind, out: r.out };
  }
  return { ok: false, kind: 'unknown', out: '' };
}

// ---------- Verification : demarrage reel du serveur et liste des outils (protocole MCP) ----------

function verifyServer(entry, { timeoutMs = 180000 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(entry.command, entry.args, { env: { ...process.env, ...entry.env }, windowsHide: true });
    let stdoutBuf = '';
    let stderr = '';
    let done = false;
    const finish = (res) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { child.kill(); } catch (_) {}
      resolve({ ...res, stderr: stderr.slice(-4000) });
    };
    const send = (msg) => { try { child.stdin.write(JSON.stringify(msg) + '\n'); } catch (_) {} };
    const timer = setTimeout(() => finish({ ok: false, error: 'Le serveur n\'a pas répondu à temps.' }), timeoutMs);

    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', (e) => finish({ ok: false, error: e.message }));
    child.on('close', (code) => {
      // Dernier message d'erreur du serveur (ex. "Error: Authentication failed: ...")
      const lines = stderr.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const err = [...lines].reverse().find((l) => /^(Error|[A-Za-z_.]*Error):/.test(l));
      const reason = err ? err.replace(/^Error:\s*/, '').replace(/\.$/, '') : `code ${code}`;
      finish({ ok: false, error: `Le serveur s'est arrêté : ${reason}.` });
    });
    child.stdout.on('data', (d) => {
      stdoutBuf += d.toString();
      let idx;
      while ((idx = stdoutBuf.indexOf('\n')) >= 0) {
        const line = stdoutBuf.slice(0, idx).trim();
        stdoutBuf = stdoutBuf.slice(idx + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch (_) { continue; }
        if (msg.id === 1) {
          if (msg.error) return finish({ ok: false, error: msg.error.message });
          send({ jsonrpc: '2.0', method: 'notifications/initialized' });
          send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
        } else if (msg.id === 2) {
          if (msg.error) return finish({ ok: false, error: msg.error.message });
          const tools = (msg.result && msg.result.tools || []).map((t) => t.name);
          return finish({ ok: true, tools });
        }
      }
    });
    send({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'nalios-mcp-installer', version: '0.1.0' } },
    });
  });
}

// Le poste a-t-il deja tout ce qu'il faut (uv + serveur en cache) ? Verification hors ligne, rapide.
async function checkPrereqs() {
  const uvx = findUvx();
  if (!uvx) return { uvx: null, serverReady: false };
  const r = await run(uvx, ['--offline', '--python', PYTHON_VERSION, MCP_PACKAGE, '--help'],
    { env: { ...baseUvEnv(), UV_PYTHON_DOWNLOADS: 'never' }, timeoutMs: 30000 });
  return { uvx, serverReady: r.code === 0 && /usage: mcp-server-odoo/i.test(r.out) };
}

module.exports = {
  checkPrereqs,
  IS_WIN, MCP_PACKAGE, PYTHON_VERSION,
  refreshPath, which, findUvx, findNpm, findGemini, findClaudeCli, findCopilotCli, findVsCode,
  run, installUv, installPythonFromPythonOrg, installGeminiCli,
  baseUvEnv, classifyUvFailure, preinstallServer, verifyServer,
};
