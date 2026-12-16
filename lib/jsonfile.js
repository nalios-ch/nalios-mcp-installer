'use strict';
// Lecture / ecriture sure des fichiers de config JSON :
// - un fichier illisible (commentaires, JSON casse) n'est JAMAIS ecrase ;
// - sauvegarde horodatee avant chaque ecriture ;
// - UTF-8 sans BOM (Claude Desktop reinitialise sa config s'il trouve un BOM).
const fs = require('fs');
const path = require('path');

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function readJson(file) {
  if (!fs.existsSync(file)) return { exists: false, data: {} };
  let text = fs.readFileSync(file, 'utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (!text.trim()) return { exists: true, data: {} };
  try {
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { exists: true, error: "le fichier ne contient pas un objet JSON" };
    }
    return { exists: true, data };
  } catch (e) {
    return { exists: true, error: `JSON illisible (${e.message}). Le fichier contient peut-être des commentaires.` };
  }
}

function writeJsonWithBackup(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const text = JSON.stringify(data, null, 2) + '\n';
  JSON.parse(text); // garde-fou : on n'ecrit qu'un JSON valide
  let backup = null;
  if (fs.existsSync(file)) {
    backup = `${file}.bak-${stamp()}`;
    let i = 1;
    while (fs.existsSync(backup)) backup = `${file}.bak-${stamp()}-${i++}`;
    fs.copyFileSync(file, backup);
  }
  fs.writeFileSync(file, text, { encoding: 'utf8' });
  return backup;
}

// Ajoute ou remplace un serveur dans "mcpServers" sans toucher au reste du fichier.
// extras : autres serveurs a ajouter seulement s'ils n'existent pas deja (jamais ecrases).
function upsertMcpServer(file, name, entry, extras = {}) {
  const r = readJson(file);
  if (r.error) throw new Error(`${file} : ${r.error} Rien n'a été modifié.`);
  const data = r.data;
  if (!data.mcpServers || typeof data.mcpServers !== 'object' || Array.isArray(data.mcpServers)) {
    data.mcpServers = {};
  }
  const replaced = Object.prototype.hasOwnProperty.call(data.mcpServers, name);
  data.mcpServers[name] = entry;
  const imported = [];
  for (const [n, e] of Object.entries(extras)) {
    if (!Object.prototype.hasOwnProperty.call(data.mcpServers, n)) { data.mcpServers[n] = e; imported.push(n); }
  }
  const backup = writeJsonWithBackup(file, data);
  return { file, backup, replaced, imported };
}

module.exports = { readJson, writeJsonWithBackup, upsertMcpServer };
