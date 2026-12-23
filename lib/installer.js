'use strict';
// Orchestration de l'installation complete. Independant d'Electron (testable avec Node).
const sys = require('./system');
const { writeTarget, claudeDesktopProblem, TARGETS } = require('./targets');
const { configDirs } = require('./paths');

function buildServerEntry({ uvx, url, db, login, apiKey, major, mode, uvEnv }) {
  const env = {
    ODOO_URL: url,
    ODOO_DB: db,
    ODOO_USER: login,
    ODOO_API_KEY: apiKey,
    ODOO_YOLO: mode === 'read' ? 'read' : 'true',
  };
  // Odoo 18 : le transport automatique ne fonctionne pas, il faut forcer XML-RPC.
  if (Number(major) === 18) env.ODOO_RPC_TRANSPORT = 'xmlrpc';
  env.ODOO_MCP_DEFAULT_LIMIT = '100';
  env.ODOO_MCP_MAX_LIMIT = '1000';
  Object.assign(env, uvEnv || sys.baseUvEnv());
  return { command: uvx, args: ['--python', sys.PYTHON_VERSION, sys.MCP_PACKAGE], env };
}

// payload : { targets: [...ids], serverName, url, db, login, apiKey, major, mode }
// hooks   : { step(id, status, detail), log(line) }
async function runInstall(payload, hooks) {
  const { step, log } = hooks;
  const sandbox = !!configDirs().sandbox;
  const results = { ok: false, targets: {}, tools: [] };

  // 0. Claude Desktop doit etre ferme : on previent avant les telechargements, pas apres.
  // writeTarget refait le controle, au cas ou Claude serait rouvert entre-temps.
  const problem = payload.targets.includes('claude-desktop') && claudeDesktopProblem();
  if (problem) { step('config-claude-desktop', 'error', problem); return results; }

  // 1. uv
  step('uv', 'running');
  let uvx = sys.findUvx();
  if (!uvx) {
    if (sandbox) { step('uv', 'error', 'uv absent (installation ignorée en mode test)'); return results; }
    await sys.installUv(log);
    uvx = sys.findUvx();
  }
  if (!uvx) { step('uv', 'error', 'Impossible d\'installer uv. Essayez : winget install astral-sh.uv -e'); return results; }
  step('uv', 'done', uvx);

  // 2. Gemini CLI si demande (non bloquant)
  if (payload.targets.includes('gemini-cli')) {
    step('gemini', 'running');
    if (sys.findGemini()) step('gemini', 'done', 'déjà installé');
    else if (sandbox) step('gemini', 'warning', 'absent (installation ignorée en mode test)');
    else {
      const g = await sys.installGeminiCli(log);
      step('gemini', g.ok ? 'done' : 'warning', g.ok ? 'installé' : g.reason);
    }
  }

  // 3. Python + serveur MCP
  step('server', 'running');
  const pre = await sys.preinstallServer(uvx, log, { sandbox });
  if (!pre.ok) {
    const hints = {
      certificate: 'Le réseau inspecte le HTTPS et uv ne reconnaît pas le certificat. Demandez à l\'IT d\'exclure github.com, pypi.org et files.pythonhosted.org de l\'inspection.',
      'python-download': 'Le téléchargement de Python est bloqué. Installez Python 3.12 depuis python.org puis réessayez.',
      network: 'Le réseau coupe les téléchargements. Essayez hors VPN ou en partage de connexion, ou demandez à l\'IT de laisser passer pypi.org et files.pythonhosted.org.',
      'file-lock': 'Un fichier reste verrouillé (antivirus ?). Redémarrez le PC puis réessayez.',
      unknown: 'Voir le journal détaillé.',
    };
    step('server', 'error', hints[pre.kind] || hints.unknown);
    results.failure = pre.kind;
    return results;
  }
  step('server', 'done', `${sys.MCP_PACKAGE} prêt`);

  const server = buildServerEntry({ ...payload, uvx, uvEnv: pre.env });

  // 4. Verification reelle du serveur avant d'ecrire quoi que ce soit
  step('verify', 'running');
  const v = await sys.verifyServer(server);
  if (!v.ok) {
    log(v.stderr || '');
    step('verify', 'error', `${v.error} Rien n'a été écrit dans les configurations.`);
    return results;
  }
  results.tools = v.tools;
  step('verify', 'done', `${v.tools.length} outils disponibles`);

  // 5. Ecriture des configurations
  let allOk = true;
  for (const id of payload.targets) {
    const key = `config-${id}`;
    step(key, 'running');
    try {
      const r = writeTarget(id, payload.serverName, server, { importStrays: !!payload.importStrays });
      results.targets[id] = { ok: true, ...r };
      step(key, 'done', r.file);
    } catch (e) {
      allOk = false;
      results.targets[id] = { ok: false, error: e.message, nextSteps: TARGETS[id].nextSteps };
      step(key, 'error', e.message);
    }
  }
  results.ok = allOk;
  results.server = { ...server, env: { ...server.env, ODOO_API_KEY: '********' } };
  return results;
}

module.exports = { buildServerEntry, runInstall };
