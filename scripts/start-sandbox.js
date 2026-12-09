'use strict';
// Lance l'app en MODE TEST : les fichiers de config sont ecrits dans ./sandbox/home
// (avec de faux dossiers Claude Desktop / Gemini) au lieu du vrai profil utilisateur.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const root = path.resolve(__dirname, '..');
const sb = path.join(root, 'sandbox');
const home = path.join(sb, 'home');

// Faux Claude Desktop (version Microsoft Store recente) avec une config existante a preserver
const claudeData = path.join(home, 'AppData', 'Local', 'Claude-Data', 'claude_pzs8sxrjxfjjc');
fs.mkdirSync(claudeData, { recursive: true });
const cfg = path.join(claudeData, 'claude_desktop_config.json');
if (!fs.existsSync(cfg)) {
  fs.writeFileSync(cfg, JSON.stringify({ preferences: { sidebarMode: 'chat' }, mcpServers: { autre: { command: 'npx', args: ['autre-serveur'] } } }, null, 2));
}
// Fausse config Gemini existante
const gem = path.join(home, '.gemini');
fs.mkdirSync(gem, { recursive: true });
const gcfg = path.join(gem, 'settings.json');
if (!fs.existsSync(gcfg)) fs.writeFileSync(gcfg, JSON.stringify({ security: { auth: { selectedType: 'oauth-personal' } } }, null, 2));

const electron = require('electron'); // chemin de l'executable
const child = spawn(electron, ['.', '--sandbox', sb], { cwd: root, stdio: 'inherit' });
child.on('close', (code) => process.exit(code || 0));
