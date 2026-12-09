'use strict';
// Outils IA cibles : detection, emplacement de la config, format de l'entree MCP.
const fs = require('fs');
const path = require('path');
const { configDirs } = require('./paths');
const { findGemini, findClaudeCli } = require('./system');
const { upsertMcpServer, readJson } = require('./jsonfile');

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

// Claude Desktop range sa config a des endroits differents selon l'installation.
// L'ordre compte : la version Microsoft Store recente lit Claude-Data, PAS l'ancien dossier
// LocalCache\Roaming\Claude (piege rencontre chez un client avec le script d'origine).
function detectClaudeDesktop() {
  const d = configDirs();
  const file = 'claude_desktop_config.json';
  if (IS_WIN) {
    const storeNew = subDirs(path.join(d.localAppData, 'Claude-Data'), 'claude_')[0];
    if (storeNew) return { installed: true, variant: 'Microsoft Store', configPath: path.join(storeNew, file) };
    const pkg = subDirs(path.join(d.localAppData, 'Packages'), 'claude_')[0];
    const storeOld = pkg && path.join(pkg, 'LocalCache', 'Roaming', 'Claude');
    if (storeOld && isDir(storeOld)) return { installed: true, variant: 'Microsoft Store (ancienne version)', configPath: path.join(storeOld, file) };
    const classic = path.join(d.appData, 'Claude');
    if (isDir(classic)) return { installed: true, variant: 'installeur classique', configPath: path.join(classic, file) };
    return { installed: false, configPath: path.join(classic, file) };
  }
  const macDir = path.join(d.home, 'Library', 'Application Support', 'Claude');
  return { installed: isDir(macDir), variant: IS_MAC ? 'Mac' : 'Linux', configPath: path.join(macDir, file) };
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

const TARGETS = {
  'claude-desktop': {
    label: 'Claude Desktop',
    detect: detectClaudeDesktop,
    entry: (server) => ({ command: server.command, args: server.args, env: server.env }),
    nextSteps: 'Quittez complètement Claude Desktop (clic droit sur l\'icône près de l\'horloge > Quitter, ou Cmd+Q sur Mac) puis relancez-le. Le serveur apparaît dans Paramètres > Développeur.',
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

function writeTarget(id, serverName, server) {
  const t = TARGETS[id];
  const info = t.detect();
  const res = upsertMcpServer(info.configPath, serverName, t.entry(server));
  return { ...res, nextSteps: t.nextSteps };
}

module.exports = { TARGETS, detectAll, writeTarget };
