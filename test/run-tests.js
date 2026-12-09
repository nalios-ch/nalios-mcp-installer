'use strict';
// Tests sans Electron : node test/run-tests.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const sb = fs.mkdtempSync(path.join(os.tmpdir(), 'nalios-mcp-test-'));
process.env.NALIOS_MCP_SANDBOX = sb;

const { normalizeUrl, toXmlValue } = require('../lib/odoo');
const { upsertMcpServer, readJson } = require('../lib/jsonfile');
const { buildServerEntry } = require('../lib/installer');
const { detectAll, writeTarget } = require('../lib/targets');
const { classifyUvFailure } = require('../lib/system');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ', name); }
  catch (e) { console.error('  FAIL', name, '\n', e); process.exitCode = 1; }
}

test('normalizeUrl retire chemin, slash final et ajoute https', () => {
  assert.strictEqual(normalizeUrl('client.odoo.com/odoo/action-123'), 'https://client.odoo.com');
  assert.strictEqual(normalizeUrl(' https://client.odoo.com/ '), 'https://client.odoo.com');
  assert.strictEqual(normalizeUrl('http://localhost:8069/web?db=x#a'), 'http://localhost:8069');
});

test('toXmlValue echappe les caracteres speciaux', () => {
  assert.strictEqual(toXmlValue('a<b&c'), '<value><string>a&lt;b&amp;c</string></value>');
  assert.strictEqual(toXmlValue(3), '<value><int>3</int></value>');
});

test('V18 ajoute ODOO_RPC_TRANSPORT, V19 non', () => {
  const base = { uvx: 'uvx', url: 'u', db: 'd', login: 'l', apiKey: 'k', mode: 'true' };
  assert.strictEqual(buildServerEntry({ ...base, major: 18 }).env.ODOO_RPC_TRANSPORT, 'xmlrpc');
  assert.strictEqual(buildServerEntry({ ...base, major: 19 }).env.ODOO_RPC_TRANSPORT, undefined);
  assert.strictEqual(buildServerEntry({ ...base, major: 19, mode: 'read' }).env.ODOO_YOLO, 'read');
  assert.deepStrictEqual(buildServerEntry({ ...base, major: 17 }).args, ['--python', '3.12', 'mcp-server-odoo@0.9.0']);
});

test('upsert preserve le reste du fichier et sauvegarde', () => {
  const f = path.join(sb, 'a', 'cfg.json');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, '﻿' + JSON.stringify({ preferences: { x: 1 }, mcpServers: { autre: { command: 'c' } } }));
  const r = upsertMcpServer(f, 'odoo', { command: 'uvx' });
  const data = readJson(f).data;
  assert.deepStrictEqual(data.preferences, { x: 1 });
  assert.ok(data.mcpServers.autre && data.mcpServers.odoo);
  assert.ok(r.backup && fs.existsSync(r.backup));
  assert.notStrictEqual(fs.readFileSync(f)[0], 0xef, 'pas de BOM');
});

test('upsert refuse un JSON avec commentaires sans le modifier', () => {
  const f = path.join(sb, 'b', 'settings.json');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const original = '{ // commentaire\n "theme": "x" }';
  fs.writeFileSync(f, original);
  assert.throws(() => upsertMcpServer(f, 'odoo', {}), /illisible/);
  assert.strictEqual(fs.readFileSync(f, 'utf8'), original);
});

test('Claude Desktop Store : Claude-Data prioritaire sur LocalCache', () => {
  const home = path.join(sb, 'home');
  const legacy = path.join(home, 'AppData', 'Local', 'Packages', 'Claude_pzs8sxrjxfjjc', 'LocalCache', 'Roaming', 'Claude');
  fs.mkdirSync(legacy, { recursive: true });
  let t = detectAll()['claude-desktop'];
  if (process.platform === 'win32') assert.ok(t.configPath.startsWith(legacy), t.configPath);
  const modern = path.join(home, 'AppData', 'Local', 'Claude-Data', 'claude_pzs8sxrjxfjjc');
  fs.mkdirSync(modern, { recursive: true });
  t = detectAll()['claude-desktop'];
  if (process.platform === 'win32') {
    assert.ok(t.configPath.startsWith(modern), t.configPath);
    assert.strictEqual(t.variant, 'Microsoft Store');
  }
});

test('writeTarget : formats Claude Code (type stdio) et Gemini', () => {
  const server = { command: 'uvx', args: ['x'], env: { A: '1' } };
  writeTarget('claude-code', 'odoo', server);
  writeTarget('gemini-cli', 'odoo', server);
  const cc = readJson(path.join(sb, 'home', '.claude.json')).data;
  assert.strictEqual(cc.mcpServers.odoo.type, 'stdio');
  const gm = readJson(path.join(sb, 'home', '.gemini', 'settings.json')).data;
  assert.deepStrictEqual(gm.mcpServers.odoo, server);
});

test('classification des erreurs uv (cas rencontres chez un client)', () => {
  assert.strictEqual(classifyUvFailure('invalid peer certificate: UnknownIssuer'), 'certificate');
  assert.strictEqual(classifyUvFailure('error: Failed to download https://github.com/astral-sh/python-build-standalone/... os error 10054'), 'python-download');
  assert.strictEqual(classifyUvFailure('pywin32 ... (os error 32)'), 'file-lock');
});

fs.rmSync(sb, { recursive: true, force: true });
console.log(`\n${passed} tests passes${process.exitCode ? ', avec des echecs' : ''}.`);
