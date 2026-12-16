'use strict';
// Quelle version de Claude Desktop est REELLEMENT installee sur ce Windows ?
// On ne se fie pas aux dossiers presents : un PC passe de la version Store a la version classique
// (ou l'inverse) garde des dossiers vides de l'ancienne version, et ecrire dedans cree un
// fichier de config que Claude ne lit jamais.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { realDirs } = require('./paths');

let cache = null;
let cacheAt = 0;

function isFile(p) {
  try { return fs.statSync(p).isFile(); } catch (_) { return false; }
}

// Paquet Microsoft Store + chemin du Claude en cours d'execution, en un seul appel PowerShell.
function queryWindows() {
  const ps = [
    "$s = @(Get-AppxPackage -Name '*Claude*' -ErrorAction SilentlyContinue | Where-Object { $_.PackageFamilyName -like 'Claude_*' } | Select-Object PackageFamilyName, @{n='Version';e={$_.Version.ToString()}})",
    "$r = @(Get-Process -Name 'claude' -ErrorAction SilentlyContinue | Where-Object { $_.Path } | Select-Object -ExpandProperty Path -Unique)",
    "[pscustomobject]@{ store = $s; running = $r } | ConvertTo-Json -Depth 4 -Compress",
  ].join('; ');
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps],
      { encoding: 'utf8', windowsHide: true, timeout: 20000 });
    const j = JSON.parse(out.trim() || '{}');
    const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
    return { store: arr(j.store), running: arr(j.running) };
  } catch (_) {
    return { store: [], running: [], queryFailed: true };
  }
}

// Renvoie { store: {pfn, version} | null, classic: chemin exe | null, running: [chemins], queryFailed }
// NALIOS_MCP_CLAUDE_INSTALL (JSON) permet de simuler une installation dans les tests.
function detectClaudeInstall({ fresh = false } = {}) {
  if (process.env.NALIOS_MCP_CLAUDE_INSTALL) return JSON.parse(process.env.NALIOS_MCP_CLAUDE_INSTALL);
  if (process.platform !== 'win32') return { store: null, classic: null, running: [] };
  if (!fresh && cache && Date.now() - cacheAt < 30000) return cache;
  const { localAppData } = realDirs();
  const q = queryWindows();
  const pkg = q.store[0] || null;
  const classic = [
    path.join(localAppData, 'AnthropicClaude', 'claude.exe'),
    path.join(localAppData, 'Programs', 'Claude', 'Claude.exe'),
  ].find(isFile) || null;
  cache = {
    store: pkg ? { pfn: pkg.PackageFamilyName, version: pkg.Version } : null,
    classic,
    running: q.running,
    queryFailed: !!q.queryFailed,
  };
  cacheAt = Date.now();
  return cache;
}

module.exports = { detectClaudeInstall };
