'use strict';
// Nouvelle version disponible ? Lecture de la derniere release GitHub, puis telechargement
// a la demande de l'utilisateur, avec controle de l'empreinte SHA-256 publiee par GitHub.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const REPO = 'nalios-ch/nalios-mcp-installer';
const RELEASES_URL = `https://github.com/${REPO}/releases/latest`;

function parseVersion(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v || '').trim());
  return m ? m.slice(1).map(Number) : null;
}

function isNewer(candidate, current) {
  const a = parseVersion(candidate); const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

function assetName(platform, arch) {
  if (platform === 'win32') return 'Nalios-MCP-Installer-Windows.exe';
  if (platform === 'darwin') return `Nalios-MCP-Installer-Mac-${arch === 'arm64' ? 'arm64' : 'x64'}.dmg`;
  return null;
}

// Renvoie { version, url, sha256, size, fileName } ou null. N'echoue jamais : sans reseau, ou si
// GitHub est bloque, l'app continue simplement sans message.
// Le Mac est parfois publie apres Windows : sans fichier pour ce systeme, on n'annonce rien.
async function checkUpdate(fetchFn, { current, platform, arch, timeoutMs = 10000 }) {
  try {
    const res = await fetchFn(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const rel = await res.json();
    if (!isNewer(rel.tag_name, current)) return null;
    const name = assetName(platform, arch);
    const asset = name && (rel.assets || []).find((a) => a.name === name);
    if (!asset || !String(asset.browser_download_url).startsWith(`https://github.com/${REPO}/releases/download/`)) return null;
    const version = parseVersion(rel.tag_name).join('.');
    const digest = /^sha256:([0-9a-f]{64})$/i.exec(asset.digest || '');
    return {
      version,
      url: asset.browser_download_url,
      sha256: digest ? digest[1].toLowerCase() : null,
      size: asset.size || 0,
      fileName: `Nalios-MCP-Installer-${version}${path.extname(name)}`,
    };
  } catch (_) { return null; }
}

// Une connexion peut se figer sans erreur en plein telechargement : sans donnees pendant
// stallMs, on abandonne et on recommence (attempts essais).
async function downloadUpdate(fetchFn, update, dir, onProgress = () => {}, { attempts = 4, stallMs = 15000 } = {}) {
  for (let i = 1; ; i++) {
    try { return await downloadOnce(fetchFn, update, dir, onProgress, stallMs); }
    catch (e) { if (i >= attempts || !e.stalled) throw e; }
  }
}

// Telecharge dans un fichier .part, renomme seulement si l'empreinte est la bonne.
async function downloadOnce(fetchFn, update, dir, onProgress, stallMs) {
  if (!update.sha256) throw new Error('Empreinte du fichier introuvable : téléchargement annulé.');
  const file = path.join(dir, update.fileName);
  const part = `${file}.part`;
  const ctrl = new AbortController();
  let timer;
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => ctrl.abort(), stallMs); };
  const stallError = () => Object.assign(new Error("Le téléchargement s'est arrêté plusieurs fois : vérifiez la connexion Internet."), { stalled: true });
  alive();
  let res;
  try { res = await fetchFn(update.url, { signal: ctrl.signal }); }
  catch (e) { clearTimeout(timer); throw ctrl.signal.aborted ? stallError() : e; }
  if (!res.ok || !res.body) clearTimeout(timer);
  if (!res.ok || !res.body) throw new Error(`Téléchargement impossible (HTTP ${res.status}).`);
  const hash = crypto.createHash('sha256');
  const out = await fs.promises.open(part, 'w');
  try {
    let done = 0; let last = -1;
    for await (const chunk of res.body) {
      alive();
      const buf = Buffer.from(chunk);
      hash.update(buf);
      await out.write(buf);
      done += buf.length;
      const pct = update.size ? Math.min(100, Math.floor((done / update.size) * 100)) : 0;
      if (pct !== last) { last = pct; onProgress(pct); }
    }
    await out.close();
    if (hash.digest('hex') !== update.sha256) throw new Error('Le fichier téléchargé est incomplet ou modifié : il a été supprimé.');
    await fs.promises.rename(part, file);
  } catch (e) {
    await out.close().catch(() => {});
    await fs.promises.rm(part, { force: true }).catch(() => {});
    throw ctrl.signal.aborted ? stallError() : e;
  } finally {
    clearTimeout(timer);
  }
  return file;
}

module.exports = { RELEASES_URL, isNewer, checkUpdate, downloadUpdate };
