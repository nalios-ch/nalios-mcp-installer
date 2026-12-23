'use strict';
// Outils IA cibles : detection, emplacement de la config, format de l'entree MCP.
const fs = require('fs');
const path = require('path');
const { configDirs } = require('./paths');
const { findGemini, findClaudeCli, findCopilotCli, findVsCode } = require('./system');
const { upsertMcpServer, readJson } = require('./jsonfile');
const { detectClaudeInstall } = require('./claude-install');

const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';

function isDir(p) {
  try { return fs.statSync(p).isDirectory(); } catch (_) { return false; }
}

function subDirs(parent, prefix) {
  try {
    return fs.readdirSync(parent, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name.toLowerCase().startsWith(prefix))
      .map((d) => path.join(parent, d.name));
  } catch (_) { return []; }
}

const CLAUDE_FILE = 'claude_desktop_config.json';

// Tous les emplacements ou un fichier de config Claude Desktop peut exister sous Windows.
function claudeWindowsLocations(pfn) {
  const d = configDirs();
  const lower = pfn ? pfn.toLowerCase() : null;
  const dataDirs = subDirs(path.join(d.localAppData, 'Claude-Data'), 'claude_');
  const pkgDirs = subDirs(path.join(d.localAppData, 'Packages'), 'claude_');
  const storeNewDir = (lower && dataDirs.find((x) => path.basename(x).toLowerCase() === lower))
    || dataDirs[0] || path.join(d.localAppData, 'Claude-Data', lower || 'claude_pzs8sxrjxfjjc');
  const pkgDir = (lower && pkgDirs.find((x) => path.basename(x).toLowerCase() === lower)) || pkgDirs[0]
    || path.join(d.localAppData, 'Packages', pfn || 'Claude_pzs8sxrjxfjjc');
  return {
    storeNew: path.join(storeNewDir, CLAUDE_FILE),
    storeOld: path.join(pkgDir, 'LocalCache', 'Roaming', 'Claude', CLAUDE_FILE),
    classic: path.join(d.appData, 'Claude', CLAUDE_FILE),
  };
}

// Un dossier contient-il vraiment les donnees de Claude ? "Local State" est cree par Claude a son
// premier lancement ; un dossier cree par un script n'a que claude_desktop_config.json.
function hasClaudeData(configFile) {
  return fs.existsSync(path.join(path.dirname(configFile), 'Local State'));
}

const OPEN_ONCE = 'Ouvrez Claude Desktop une fois, quittez-le complètement, puis rouvrez cette application.';

// Version Microsoft Store : ou sont les donnees de Claude EN CE MOMENT ?
// Les versions recentes deplacent elles-memes leurs donnees vers Claude-Data, au demarrage.
// Si ce dossier existe deja, Claude croit le deplacement fait et repart de zero, sans les sessions :
// il ne faut donc JAMAIS le creer a sa place. Tant que le deplacement n'a pas eu lieu, on ecrit
// dans l'ancien dossier, et Claude emporte la config avec le reste.
function locateStoreConfig(loc, oldVersion) {
  if (!oldVersion && hasClaudeData(loc.storeNew)) return { configPath: loc.storeNew };
  const previous = [loc.storeOld, loc.classic].find(hasClaudeData);
  if (!oldVersion && previous && isDir(path.dirname(loc.storeNew))) {
    return {
      configPath: loc.storeNew,
      blocked: `Le dossier ${path.dirname(loc.storeNew)} a été créé avant que Claude y déplace ses données. N'ouvrez pas Claude et contactez Nalios : vos sessions sont intactes dans ${path.dirname(previous)}.`,
    };
  }
  if (previous) return { configPath: previous };
  return { configPath: oldVersion ? loc.storeOld : loc.storeNew, blocked: OPEN_ONCE };
}

// Claude Desktop lit un fichier different selon son installation :
//  - installeur classique          -> %APPDATA%\Claude
//  - Microsoft Store, version 18+  -> %LOCALAPPDATA%\Claude-Data\claude_<id>, une fois ses donnees deplacees
//  - Microsoft Store, avant cela   -> %LOCALAPPDATA%\Packages\Claude_<id>\LocalCache\Roaming\Claude ou %APPDATA%\Claude
// Store ou classique : le choix se fait sur l'installation REELLE (paquet Store, exe classique, process
// en cours), jamais sur les dossiers presents. Les autres fichiers trouves sont signales ("strays") :
// Claude ne les lit pas, mais ils contiennent parfois des connexions a recuperer.
// info.blocked : raison pour laquelle on ne peut rien ecrire. info.running : Claude Desktop est ouvert.
function detectClaudeDesktop(options = {}) {
  const d = configDirs();
  if (!IS_WIN) {
    const macDir = path.join(d.home, 'Library', 'Application Support', 'Claude');
    return { installed: isDir(macDir), variant: IS_MAC ? 'Mac' : 'Linux', configPath: path.join(macDir, CLAUDE_FILE), strays: [] };
  }
  const inst = detectClaudeInstall(options);
  const loc = claudeWindowsLocations(inst.store && inst.store.pfn);
  const runningStore = (inst.running || []).some((p) => /\\WindowsApps\\/i.test(p));
  // Attention : Claude Code s'appelle aussi claude.exe, on ne retient que les dossiers de Claude Desktop
  const runningClassic = (inst.running || []).some((p) => /\\AnthropicClaude\\|\\Programs\\Claude\\/i.test(p));

  let kind = null;
  if (inst.store && inst.classic) kind = runningClassic && !runningStore ? 'classic' : 'store';
  else if (inst.store) kind = 'store';
  else if (inst.classic) kind = 'classic';

  let info;
  if (kind === 'store') {
    const major = parseInt(String(inst.store.version || '').split('.')[0], 10);
    const old = Number.isFinite(major) && major < 18;
    info = { installed: true, variant: old ? 'Microsoft Store (ancienne version)' : 'Microsoft Store', ...locateStoreConfig(loc, old) };
  } else if (kind === 'classic') {
    info = { installed: true, variant: 'installeur classique', configPath: loc.classic };
    if (!isDir(path.dirname(loc.classic))) info.blocked = OPEN_ONCE;
  } else {
    info = { installed: false, variant: null, configPath: loc.classic };
  }
  info.running = runningStore || runningClassic;
  if (inst.store && inst.classic) info.variant += ' (les deux versions sont installées)';
  if (inst.queryFailed) info.detectionWarning = 'Détection du Microsoft Store impossible sur ce poste.';

  // Fichiers de config que Claude ne lit pas
  info.strays = Object.values(loc)
    .filter((f) => path.resolve(f) !== path.resolve(info.configPath) && fs.existsSync(f))
    .map((f) => {
      const r = readJson(f);
      const servers = r.data && r.data.mcpServers && typeof r.data.mcpServers === 'object' ? r.data.mcpServers : {};
      return { file: f, servers: Object.keys(servers), error: r.error || null };
    });
  return info;
}

function detectGemini() {
  const d = configDirs();
  const bin = findGemini();
  return { installed: !!bin, binary: bin, configPath: path.join(d.home, '.gemini', 'settings.json') };
}

function detectClaudeCode() {
  const d = configDirs();
  const configPath = path.join(d.home, '.claude.json');
  return { installed: fs.existsSync(configPath) || !!findClaudeCli(), configPath };
}

// GitHub Copilot : un seul fichier, lu par VS Code ET par Copilot CLI.
// L'ancien mcp.json du profil VS Code (cle "servers") est deprecie pour Copilot : on n'y ecrit pas.
function detectGithubCopilot() {
  const d = configDirs();
  const dir = (!d.sandbox && process.env.COPILOT_HOME) || path.join(d.home, '.copilot');
  const configPath = path.join(dir, 'mcp-config.json');
  const vscode = findVsCode();
  const cli = findCopilotCli();
  return {
    installed: !!(vscode || cli),
    variant: [vscode && 'VS Code', cli && 'Copilot CLI'].filter(Boolean).join(' + ') || null,
    // VS Code seul ne prouve pas que Copilot est utilise : on ne coche pas la carte d'office
    preselect: !!cli || fs.existsSync(configPath),
    configPath,
  };
}

const TARGETS = {
  'claude-desktop': {
    label: 'Claude Desktop',
    detect: detectClaudeDesktop,
    entry: (server) => ({ command: server.command, args: server.args, env: server.env }),
    nextSteps: IS_WIN
      ? 'Ouvrez Claude Desktop. Le serveur apparaît dans Paramètres > Développeur.'
      : 'Quittez complètement Claude Desktop (Cmd+Q) puis relancez-le. Le serveur apparaît dans Paramètres > Développeur.',
  },
  'claude-code': {
    label: 'Claude Code',
    detect: detectClaudeCode,
    entry: (server) => ({ type: 'stdio', command: server.command, args: server.args, env: server.env }),
    nextSteps: 'Relancez vos sessions Claude Code, puis tapez /mcp pour voir le serveur.',
  },
  'gemini-cli': {
    label: 'Gemini CLI',
    detect: detectGemini,
    entry: (server) => ({ command: server.command, args: server.args, env: server.env }),
    nextSteps: 'Ouvrez un NOUVEAU terminal, tapez gemini (connexion Google au premier lancement), puis /mcp.',
  },
  'github-copilot': {
    label: 'GitHub Copilot',
    detect: detectGithubCopilot,
    entry: (server) => ({ type: 'stdio', command: server.command, args: server.args, env: server.env, tools: ['*'] }),
    nextSteps: 'VS Code : mettez-le à jour, relancez-le, puis ouvrez une nouvelle session de chat Copilot. Copilot CLI : relancez copilot, puis tapez /mcp. Avec un compte Copilot d\'entreprise, l\'administrateur GitHub peut bloquer les serveurs MCP.',
  },
};

function detectAll() {
  const out = {};
  for (const [id, t] of Object.entries(TARGETS)) {
    try {
      const info = { id, label: t.label, ...t.detect() };
      // Connexions MCP deja presentes dans la config (pour ne pas en ecraser une par erreur)
      const r = readJson(info.configPath);
      info.servers = r.data && r.data.mcpServers && typeof r.data.mcpServers === 'object' ? Object.keys(r.data.mcpServers) : [];
      if (r.error) info.configError = r.error;
      out[id] = info;
    } catch (e) { out[id] = { id, label: t.label, installed: false, servers: [], error: e.message }; }
  }
  return out;
}

// Raison de ne pas toucher a la config de Claude Desktop maintenant, ou null.
// Ouvert, Claude reecrit ce fichier avec ses propres reglages : les deux ecritures se perdraient.
function claudeDesktopProblem() {
  const info = detectClaudeDesktop({ fresh: true });
  if (!info.installed) return 'Claude Desktop n\'est pas installé sur ce poste : rien n\'a été écrit. Installez-le (claude.ai/download), lancez-le une fois, puis relancez cette application.';
  if (info.blocked) return info.blocked;
  if (info.running) return 'Claude Desktop est ouvert. Quittez-le complètement (clic droit sur l\'icône près de l\'horloge > Quitter), puis cliquez sur Réessayer.';
  return null;
}

// options.importStrays : recopie dans le bon fichier les connexions des fichiers ignores par Claude
// (sans jamais ecraser une connexion existante). Les fichiers ignores ne sont pas modifies.
function writeTarget(id, serverName, server, options = {}) {
  const t = TARGETS[id];
  const problem = id === 'claude-desktop' && claudeDesktopProblem();
  if (problem) throw new Error(problem);
  const info = t.detect();
  const extras = {};
  if (options.importStrays && info.strays) {
    for (const s of info.strays) {
      const r = readJson(s.file);
      const servers = (r.data && r.data.mcpServers) || {};
      for (const [name, entry] of Object.entries(servers)) {
        if (name !== serverName && !(name in extras)) extras[name] = entry;
      }
    }
  }
  const res = upsertMcpServer(info.configPath, serverName, t.entry(server), extras);
  return { ...res, variant: info.variant, nextSteps: t.nextSteps };
}

module.exports = { TARGETS, detectAll, writeTarget, claudeDesktopProblem };
