'use strict';
// Tests sans Electron : node test/run-tests.js
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const sb = fs.mkdtempSync(path.join(os.tmpdir(), 'nalios-mcp-test-'));
process.env.NALIOS_MCP_SANDBOX = sb;

const { normalizeUrl, toXmlValue } = require('../lib/odoo');
const { upsertMcpServer, readJson } = require('../lib/jsonfile');
const { buildServerEntry } = require('../lib/installer');
const { detectAll, writeTarget } = require('../lib/targets');
const { classifyUvFailure, findCopilotCli } = require('../lib/system');
const { isNewer, checkUpdate, downloadUpdate } = require('../lib/update');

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

// ---- Claude Desktop : choix du fichier selon l'installation REELLE (Store / classique) ----
if (process.platform === 'win32') {
  const home = path.join(sb, 'home');
  const P = {
    storeNew: path.join(home, 'AppData', 'Local', 'Claude-Data', 'claude_pzs8sxrjxfjjc', 'claude_desktop_config.json'),
    storeOld: path.join(home, 'AppData', 'Local', 'Packages', 'Claude_pzs8sxrjxfjjc', 'LocalCache', 'Roaming', 'Claude', 'claude_desktop_config.json'),
    classic: path.join(home, 'AppData', 'Roaming', 'Claude', 'claude_desktop_config.json'),
  };
  const STORE = { pfn: 'Claude_pzs8sxrjxfjjc', version: '19.28495.1.0' };
  const install = (o) => { process.env.NALIOS_MCP_CLAUDE_INSTALL = JSON.stringify({ store: null, classic: null, running: [], ...o }); };
  const reset = () => { fs.rmSync(path.join(home, 'AppData'), { recursive: true, force: true }); };
  const put = (f, servers) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify({ mcpServers: servers })); };
  const used = (f) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(path.join(path.dirname(f), 'Local State'), '{}'); };
  const newDir = path.dirname(P.storeNew);
  const desk = () => detectAll()['claude-desktop'];
  const server = { command: 'uvx', args: ['x'], env: {} };

  test('Store recent, jamais lance : refuse d\'ecrire et ne cree pas Claude-Data', () => {
    reset(); install({ store: STORE });
    fs.mkdirSync(path.dirname(P.classic), { recursive: true }); // reste vide d'une ancienne version classique
    assert.ok(desk().blocked);
    assert.throws(() => writeTarget('claude-desktop', 'odoo', server), /une fois/);
    assert.ok(!fs.existsSync(newDir) && !fs.existsSync(P.classic));
  });

  // Cas reel : l'app creait Claude-Data, Claude croyait ses donnees deja deplacees et perdait les sessions
  for (const [where, file] of [['Roaming', P.classic], ['LocalCache', P.storeOld]]) {
    test(`Store recent, donnees pas encore deplacees (${where}) : ecrit dans l'ancien dossier, sans creer Claude-Data`, () => {
      reset(); install({ store: STORE });
      used(file); put(file, { existante: { command: 'e' } });
      assert.strictEqual(desk().configPath, file);
      writeTarget('claude-desktop', 'odoo', server);
      assert.deepStrictEqual(Object.keys(readJson(file).data.mcpServers), ['existante', 'odoo']);
      assert.ok(!fs.existsSync(path.dirname(newDir)), 'Claude-Data ne doit pas etre cree');
    });
  }

  test('Store recent, Claude-Data cree trop tot par une ancienne version de l\'app : bloque', () => {
    reset(); install({ store: STORE });
    used(P.classic); put(P.storeNew, { odoo: { command: 'x' } });
    const before = fs.readFileSync(P.storeNew, 'utf8');
    assert.throws(() => writeTarget('claude-desktop', 'odoo', server), /contactez Nalios/);
    assert.strictEqual(fs.readFileSync(P.storeNew, 'utf8'), before);
  });

  test('Claude Desktop ouvert : refuse d\'ecrire ; Claude Code ouvert ne gene pas', () => {
    reset(); used(P.storeNew); put(P.storeNew, {});
    install({ store: STORE, running: ['C:\\Program Files\\WindowsApps\\Claude_19.0_x64__pzs8sxrjxfjjc\\app\\claude.exe'] });
    assert.throws(() => writeTarget('claude-desktop', 'odoo', server), /est ouvert/);
    assert.deepStrictEqual(readJson(P.storeNew).data.mcpServers, {});
    install({ store: STORE, running: [path.join(newDir, 'claude-code', '2.1', 'claude.exe')] });
    writeTarget('claude-desktop', 'odoo', server);
    assert.ok(readJson(P.storeNew).data.mcpServers.odoo);
  });

  test('Store recent + ancien fichier classique : signale et recupere ses connexions sans y toucher', () => {
    reset(); install({ store: STORE });
    put(P.classic, { ancienne: { command: 'a' }, odoo: { command: 'vieux' } });
    used(P.storeNew); put(P.storeNew, { existante: { command: 'e' } });
    const t = desk();
    assert.strictEqual(t.strays.length, 1);
    assert.deepStrictEqual(t.strays[0].servers, ['ancienne', 'odoo']);
    const before = fs.readFileSync(P.classic, 'utf8');
    const r = writeTarget('claude-desktop', 'odoo', server, { importStrays: true });
    assert.deepStrictEqual(r.imported, ['ancienne']); // "odoo" n'est pas ecrase par l'ancien
    const data = readJson(P.storeNew).data.mcpServers;
    assert.deepStrictEqual(Object.keys(data).sort(), ['ancienne', 'existante', 'odoo']);
    assert.strictEqual(data.odoo.command, 'uvx');
    assert.strictEqual(fs.readFileSync(P.classic, 'utf8'), before, 'ancien fichier intact');
  });

  test('Installeur classique + vieux dossier Claude-Data : ecrit dans le classique', () => {
    reset(); install({ classic: 'C:\\x\\AnthropicClaude\\claude.exe' });
    put(P.storeNew, {});
    assert.strictEqual(desk().configPath, P.classic);
    assert.strictEqual(desk().variant, 'installeur classique');
  });

  test('Store ancienne version (< 18) : LocalCache', () => {
    reset(); install({ store: { ...STORE, version: '0.9.2.0' } });
    used(P.storeOld);
    assert.strictEqual(desk().configPath, P.storeOld);
  });

  test('Les deux installes : celui qui tourne gagne, Claude Code ne compte pas', () => {
    reset(); used(P.storeNew); used(P.classic);
    install({ store: STORE, classic: 'C:\\x\\AnthropicClaude\\claude.exe', running: ['C:\\Users\\u\\AppData\\Local\\AnthropicClaude\\app-1.0\\claude.exe'] });
    assert.strictEqual(desk().configPath, P.classic);
    install({ store: STORE, classic: 'C:\\x\\AnthropicClaude\\claude.exe', running: ['C:\\Users\\u\\AppData\\Local\\Claude-Data\\claude_pzs8sxrjxfjjc\\claude-code\\2.1\\claude.exe'] });
    assert.strictEqual(desk().configPath, P.storeNew);
  });

  test('Claude Desktop absent : refuse d\'ecrire, aucun fichier cree', () => {
    reset(); install({});
    assert.strictEqual(desk().installed, false);
    assert.throws(() => writeTarget('claude-desktop', 'odoo', server), /pas installé/);
    assert.ok(!Object.values(P).some((f) => fs.existsSync(f)));
  });

  delete process.env.NALIOS_MCP_CLAUDE_INSTALL;
}

test('writeTarget : formats Claude Code (type stdio) et Gemini', () => {
  const server = { command: 'uvx', args: ['x'], env: { A: '1' } };
  writeTarget('claude-code', 'odoo', server);
  writeTarget('gemini-cli', 'odoo', server);
  const cc = readJson(path.join(sb, 'home', '.claude.json')).data;
  assert.strictEqual(cc.mcpServers.odoo.type, 'stdio');
  const gm = readJson(path.join(sb, 'home', '.gemini', 'settings.json')).data;
  assert.deepStrictEqual(gm.mcpServers.odoo, server);
});

test('GitHub Copilot : ~/.copilot/mcp-config.json, format mcpServers avec tools', () => {
  const file = path.join(sb, 'home', '.copilot', 'mcp-config.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { autre: { type: 'http', url: 'https://x' } } }));
  const saved = process.env.COPILOT_HOME;
  process.env.COPILOT_HOME = path.join(sb, 'ailleurs'); // ignore en mode test
  const t = detectAll()['github-copilot'];
  assert.strictEqual(t.configPath, file);
  assert.deepStrictEqual(t.servers, ['autre']);
  assert.strictEqual(t.preselect, true);
  writeTarget('github-copilot', 'odoo', { command: 'uvx', args: ['x'], env: { A: '1' } });
  if (saved === undefined) delete process.env.COPILOT_HOME; else process.env.COPILOT_HOME = saved;
  const data = readJson(file).data;
  assert.deepStrictEqual(data.mcpServers.odoo, { type: 'stdio', command: 'uvx', args: ['x'], env: { A: '1' }, tools: ['*'] });
  assert.strictEqual(data.mcpServers.autre.url, 'https://x');
  assert.ok(!('servers' in data));
});

test('Copilot CLI : le faux "copilot" pose par VS Code ne compte pas', () => {
  const ext = process.platform === 'win32' ? '.exe' : '';
  const shim = path.join(sb, 'bin', 'copilot-shim'); const real = path.join(sb, 'bin', 'vrai');
  for (const d of [shim, real]) { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'copilot' + ext), ''); }
  const savedPath = process.env.PATH;
  process.env.PATH = shim;
  const onlyShim = findCopilotCli();
  process.env.PATH = [shim, real].join(path.delimiter);
  const both = findCopilotCli();
  process.env.PATH = savedPath;
  assert.ok(!onlyShim || !onlyShim.startsWith(sb), String(onlyShim));
  assert.strictEqual(both, path.join(real, 'copilot' + ext));
});

test('classification des erreurs uv (cas rencontres chez un client)', () => {
  assert.strictEqual(classifyUvFailure('invalid peer certificate: UnknownIssuer'), 'certificate');
  assert.strictEqual(classifyUvFailure('error: Failed to download https://github.com/astral-sh/python-build-standalone/... os error 10054'), 'python-download');
  assert.strictEqual(classifyUvFailure('pywin32 ... (os error 32)'), 'file-lock');
});

// ---- Mise a jour ----
async function testAsync(name, fn) {
  try { await fn(); passed++; console.log('  ok  ', name); }
  catch (e) { console.error('  FAIL', name, '\n', e); process.exitCode = 1; }
}

(async () => {
  const base = 'https://github.com/nalios-ch/nalios-mcp-installer/releases/download/v0.10.0/';
  const content = Buffer.from('nouvelle version'.repeat(1000));
  const sha = crypto.createHash('sha256').update(content).digest('hex');
  const release = { tag_name: 'v0.10.0', assets: [{ name: 'Nalios-MCP-Installer-Windows.exe', browser_download_url: base + 'Nalios-MCP-Installer-Windows.exe', digest: 'sha256:' + sha, size: content.length }] };
  const api = (r) => async () => new Response(JSON.stringify(r));
  const win = { current: '0.9.0', platform: 'win32', arch: 'x64' };

  await testAsync('Mise a jour : comparaison numerique des versions', async () => {
    assert.ok(isNewer('v0.10.0', '0.9.0'));
    assert.ok(!isNewer('v0.9.0', '0.9.0') && !isNewer('v0.8.9', '0.9.0') && !isNewer('nightly', '0.9.0'));
  });

  await testAsync('Mise a jour : annoncee seulement si un fichier existe pour ce systeme', async () => {
    assert.strictEqual((await checkUpdate(api(release), win)).version, '0.10.0');
    assert.strictEqual(await checkUpdate(api(release), { ...win, current: '0.10.0' }), null);
    assert.strictEqual(await checkUpdate(api(release), { ...win, platform: 'darwin', arch: 'arm64' }), null); // Mac pas encore publie
    const evil = { ...release, assets: [{ ...release.assets[0], browser_download_url: 'https://example.com/x.exe' }] };
    assert.strictEqual(await checkUpdate(api(evil), win), null);
  });

  await testAsync('Mise a jour : sans reseau ou GitHub en erreur, aucun message', async () => {
    assert.strictEqual(await checkUpdate(async () => { throw new Error('hors ligne'); }, win), null);
    assert.strictEqual(await checkUpdate(async () => new Response('', { status: 403 }), win), null);
  });

  await testAsync('Mise a jour : fichier garde seulement si l\'empreinte est bonne', async () => {
    const dir = fs.mkdtempSync(path.join(sb, 'dl-'));
    const u = await checkUpdate(api(release), win);
    const pcts = [];
    const file = await downloadUpdate(async () => new Response(content), u, dir, (p) => pcts.push(p));
    assert.strictEqual(path.basename(file), 'Nalios-MCP-Installer-0.10.0.exe');
    assert.ok(fs.readFileSync(file).equals(content));
    assert.strictEqual(pcts.at(-1), 100);
    fs.rmSync(file);
    await assert.rejects(downloadUpdate(async () => new Response('tronque'), u, dir), /incomplet ou modifié/);
    await assert.rejects(downloadUpdate(async () => new Response(content), { ...u, sha256: null }, dir), /Empreinte/);
    assert.deepStrictEqual(fs.readdirSync(dir), []);
  });

  await testAsync("Mise a jour : telechargement fige, relance seul puis abandonne proprement", async () => {
    const dir = fs.mkdtempSync(path.join(sb, "dl-"));
    const u = await checkUpdate(api(release), win);
    const frozen = (signal) => new Response(new ReadableStream({ start(c) { c.enqueue(content.subarray(0, 100)); signal.addEventListener("abort", () => c.error(new Error("aborted"))); } }));
    let calls = 0;
    const file = await downloadUpdate(async (_u, o) => (++calls < 3 ? frozen(o.signal) : new Response(content)), u, dir, () => {}, { stallMs: 50 });
    assert.strictEqual(calls, 3);
    assert.ok(fs.readFileSync(file).equals(content));
    fs.rmSync(file);
    calls = 0;
    await assert.rejects(downloadUpdate(async (_u, o) => { calls++; return frozen(o.signal); }, u, dir, () => {}, { attempts: 2, stallMs: 50 }), /arrêté plusieurs fois/);
    assert.strictEqual(calls, 2);
    assert.deepStrictEqual(fs.readdirSync(dir), []);
  });

  fs.rmSync(sb, { recursive: true, force: true });
  console.log(`\n${passed} tests passes${process.exitCode ? ', avec des echecs' : ''}.`);
})();
