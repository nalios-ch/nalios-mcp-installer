'use strict';
// Emplacements utilisateur. En mode test (NALIOS_MCP_SANDBOX=<dossier>), les fichiers de
// configuration sont lus/ecrits dans ce dossier : la vraie config du poste n'est jamais touchee.
// Les binaires (uv, node, gemini...) sont toujours cherches sur le vrai poste.
const os = require('os');
const path = require('path');

function realDirs() {
  const home = os.homedir();
  return {
    home,
    localAppData: process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'),
    appData: process.env.APPDATA || path.join(home, 'AppData', 'Roaming'),
  };
}

function configDirs() {
  const sb = process.env.NALIOS_MCP_SANDBOX;
  if (!sb) return { ...realDirs(), sandbox: null };
  const home = path.join(sb, 'home');
  return {
    home,
    localAppData: path.join(home, 'AppData', 'Local'),
    appData: path.join(home, 'AppData', 'Roaming'),
    sandbox: sb,
  };
}

module.exports = { realDirs, configDirs };
