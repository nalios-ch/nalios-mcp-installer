'use strict';
// Dialogue avec l'instance Odoo du client : detection de la version et des bases,
// test de la cle API. Toutes les fonctions recoivent fetchFn (net.fetch d'Electron dans l'app,
// qui utilise les certificats et le proxy du systeme ; fetch de Node dans les tests).

function normalizeUrl(input) {
  let s = String(input || '').trim();
  if (!s) throw new Error('URL vide');
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  const u = new URL(s);
  return u.origin; // retire /odoo, /web, /, ?db=... : le serveur MCP veut l'adresse de base
}

async function jsonRpc(fetchFn, base, route, params = {}) {
  const res = await fetchFn(base + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', method: 'call', params, id: 1 }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} sur ${route}`);
  const data = await res.json();
  if (data.error) throw new Error((data.error.data && data.error.data.message) || data.error.message || 'Erreur Odoo');
  return data.result;
}

// ---------- XML-RPC minimal (authentification par cle API) ----------

function xmlEscape(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function toXmlValue(v) {
  if (typeof v === 'number' && Number.isInteger(v)) return `<value><int>${v}</int></value>`;
  if (typeof v === 'boolean') return `<value><boolean>${v ? 1 : 0}</boolean></value>`;
  if (Array.isArray(v)) return `<value><array><data>${v.map(toXmlValue).join('')}</data></array></value>`;
  if (v && typeof v === 'object') {
    const members = Object.entries(v).map(([k, val]) => `<member><name>${xmlEscape(k)}</name>${toXmlValue(val)}</member>`).join('');
    return `<value><struct>${members}</struct></value>`;
  }
  return `<value><string>${xmlEscape(v)}</string></value>`;
}

function xmlUnescape(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

async function xmlRpc(fetchFn, base, endpoint, method, params) {
  const body = `<?xml version="1.0"?><methodCall><methodName>${method}</methodName><params>${params.map((p) => `<param>${toXmlValue(p)}</param>`).join('')}</params></methodCall>`;
  const res = await fetchFn(`${base}/xmlrpc/2/${endpoint}`, { method: 'POST', headers: { 'Content-Type': 'text/xml' }, body });
  if (!res.ok) throw new Error(`HTTP ${res.status} sur /xmlrpc/2/${endpoint}`);
  const text = await res.text();
  if (/<fault>/.test(text)) {
    const m = text.match(/<name>faultString<\/name>\s*<value>(?:<string>)?([\s\S]*?)(?:<\/string>)?<\/value>/);
    const msg = m ? xmlUnescape(m[1]).trim().split('\n').pop() : 'Erreur XML-RPC';
    throw new Error(msg);
  }
  return text;
}

function firstScalar(xml) {
  const m = xml.match(/<params>\s*<param>\s*<value>\s*<(int|i4|boolean|string)>([\s\S]*?)<\/\1>/);
  if (!m) return null;
  if (m[1] === 'boolean') return m[2].trim() === '1';
  if (m[1] === 'string') return xmlUnescape(m[2]);
  return parseInt(m[2], 10);
}

// ---------- API utilisee par l'app ----------

// Analyse une URL : version d'Odoo et liste des bases (si le listing est autorise).
async function analyze(fetchFn, urlInput) {
  const url = normalizeUrl(urlInput);
  const info = await jsonRpc(fetchFn, url, '/web/webclient/version_info');
  const serie = info.server_serie || String(info.server_version || '');
  const major = (info.server_version_info && info.server_version_info[0]) || parseInt(serie, 10) || null;
  const edition = /e$/.test(String(info.server_version || '')) ? 'Enterprise' : 'Community';
  let dbs = null;
  try {
    const r = await jsonRpc(fetchFn, url, '/web/database/list');
    if (Array.isArray(r)) dbs = r;
  } catch (_) { dbs = null; } // listing desactive : saisie manuelle
  return { url, serie, major, edition, dbs };
}

// Verifie le couple login / cle API et renvoie le nom de l'utilisateur.
async function testLogin(fetchFn, { url, db, login, apiKey }) {
  const base = normalizeUrl(url);
  let authXml;
  try {
    authXml = await xmlRpc(fetchFn, base, 'common', 'authenticate', [db, login, apiKey, {}]);
  } catch (e) {
    if (/database .* does not exist|KeyError|db_name|not found/i.test(e.message)) {
      return { ok: false, reason: 'db', message: `La base « ${db} » n'existe pas sur ce serveur.` };
    }
    throw e;
  }
  const uid = firstScalar(authXml);
  if (!uid) return { ok: false, reason: 'auth', message: 'Identifiant ou clé API refusés par Odoo.' };
  let name = login;
  try {
    const readXml = await xmlRpc(fetchFn, base, 'object', 'execute_kw',
      [db, uid, apiKey, 'res.users', 'read', [[uid]], { fields: ['name'] }]);
    const m = readXml.match(/<name>name<\/name>\s*<value>\s*<string>([\s\S]*?)<\/string>/);
    if (m) name = xmlUnescape(m[1]);
  } catch (_) { /* le nom est un bonus */ }
  return { ok: true, uid, name };
}

module.exports = { normalizeUrl, analyze, testLogin, toXmlValue };
