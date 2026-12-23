'use strict';
/* global api */
const $ = (id) => document.getElementById(id);

const TARGET_INFO = {
  'claude-desktop': { name: 'Claude Desktop', desc: "L'application Claude sur Windows ou Mac." },
  'claude-code': { name: 'Claude Code', desc: 'Claude en ligne de commande, pour les profils techniques.' },
  'gemini-cli': { name: 'Gemini CLI', desc: 'Gemini (Google) dans le terminal. Installé automatiquement si absent.' },
  'github-copilot': { name: 'GitHub Copilot', desc: 'Copilot dans VS Code ou dans le terminal, pour les développeurs. Compte GitHub Copilot requis.' },
};

const state = {
  env: null,
  step: 1,
  targets: new Set(),
  mode: 'true',
  analyzed: null,
  tested: false,
  installing: false,
  importStrays: true,
  result: null,
  steps: {},
  log: [],
};

// ---------------- Conseils (colonne de droite) ----------------

const TIPS = {
  1: `
    <h2>Conseils</h2>
    <div class="tip"><strong>Quel outil choisir ?</strong><br>Claude Desktop pour la plupart des utilisateurs. Gemini CLI et Claude Code s'utilisent dans un terminal, GitHub Copilot surtout dans VS Code : plutôt pour les profils techniques.</div>
    <div class="tip"><strong>Lecture seule</strong><br>Idéal pour l'analyse et le reporting : l'IA peut chercher et lire, mais jamais créer, modifier ou supprimer.</div>
    <div class="tip"><strong>Rien n'est installé dans Odoo.</strong> La connexion passe par l'API standard d'Odoo, avec les droits de l'utilisateur. Tout ce que fait l'IA est tracé à son nom.</div>`,
  2: `
    <h2>Conseils</h2>
    <div class="tip"><strong>Créer la clé API</strong>
      <ol>
        <li>Dans Odoo : avatar en haut à droite → <em>Mon profil</em>.</li>
        <li>Onglet <em>Sécurité du compte</em> → <em>Nouvelle clé API</em>.</li>
        <li>Description claire (ex. « IA – PC portable »), durée la plus longue.</li>
        <li>Copiez la clé tout de suite : Odoo ne la réaffiche jamais.</li>
      </ol>
    </div>
    <div class="tip"><strong>Connexion Microsoft / Google (SSO) ?</strong><br>Sans mot de passe Odoo, l'utilisateur ne peut pas créer sa clé lui-même : demandez à Nalios.</div>
    <div class="tip"><strong>Nom de la base</strong><br>C'est le nom technique, détecté automatiquement quand Odoo l'autorise. Sur Odoo.sh il ressemble à <code>projet-main-12345678</code>.</div>
    <div class="tip warn"><strong>Confidentialité</strong><br>Les données lues par l'IA passent par les serveurs d'Anthropic (Claude), de Google (Gemini) ou de GitHub (Copilot). À valider avec le client pour les données sensibles.</div>`,
  3: `
    <h2>Pendant l'installation</h2>
    <div class="tip warn"><strong>Claude Desktop doit être fermé</strong><br>Quittez-le complètement avant de lancer l'installation : clic droit sur l'icône près de l'horloge → <em>Quitter</em> (Cmd+Q sur Mac).</div>
    <div class="tip">Comptez <strong>2 à 10 minutes</strong> selon le réseau. Rien n'est demandé, sauf une éventuelle validation Windows si Node.js ou Python doivent être installés.</div>
    <div class="tip"><strong>Réseau d'entreprise</strong><br>Inspection HTTPS, proxy ou téléchargements coupés sont détectés : l'application change de méthode automatiquement.</div>
    <div class="tip"><strong>Sécurité</strong><br>L'application démarre le serveur et vérifie la connexion à Odoo <em>avant</em> d'écrire la configuration. Chaque fichier modifié est sauvegardé (<code>.bak-date</code>).</div>
    <div class="tip">En cas d'échec, cliquez sur <strong>Copier le diagnostic</strong> et envoyez-le à Nalios. La clé API n'y figure pas.</div>`,
  4: `
    <h2>Et maintenant ?</h2>
    <div class="tip"><strong>Confirmations</strong><br>L'outil IA demande l'accord avant d'utiliser Odoo. Autorisez durablement la lecture, gardez la confirmation pour les modifications.</div>
    <div class="tip"><strong>Testez d'abord</strong> les modifications en masse sur une base de test.</div>
    <div class="tip warn"><strong>Clé API</strong><br>Elle est enregistrée en clair sur ce poste. En cas de perte du PC ou de départ de l'utilisateur, révoquez-la dans Odoo (Mon profil → Sécurité du compte).</div>`,
};

// ---------------- Navigation ----------------

function go(step) {
  state.step = step;
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('hidden', Number(s.dataset.screen) !== step));
  document.querySelectorAll('#steps li').forEach((li) => {
    const n = Number(li.dataset.step);
    li.classList.toggle('active', n === step);
    li.classList.toggle('done', n < step);
  });
  $('tips').innerHTML = TIPS[step];
  if (step === 3) prepareInstallScreen();
}

document.querySelectorAll('[data-back]').forEach((b) => b.addEventListener('click', () => {
  if (!state.installing) go(Number(b.dataset.back));
}));

// ---------------- Étape 1 : outils ----------------

function renderTargets() {
  const box = $('target-cards');
  box.innerHTML = '';
  for (const id of Object.keys(TARGET_INFO)) {
    const info = TARGET_INFO[id];
    const det = state.env.targets[id] || {};
    let badge;
    if (det.installed) badge = `<span class="badge ok">Détecté${det.variant ? ' · ' + esc(det.variant) : ''}</span>`;
    else if (id === 'gemini-cli') badge = '<span class="badge warn">Sera installé</span>';
    else badge = '<span class="badge no">Non détecté</span>';
    // Claude Desktop absent : on n'écrit rien (sinon on créerait un fichier qu'aucun Claude ne lit)
    // det.blocked : Claude n'a pas encore préparé son dossier de données, on ne le crée pas à sa place
    const missing = id === 'claude-desktop' && !det.installed && state.env.platform === 'win32';
    const blocked = missing || !!det.blocked;
    if (blocked) state.targets.delete(id);
    const card = document.createElement('div');
    card.className = 'card' + (state.targets.has(id) ? ' selected' : '') + (blocked ? ' disabled' : '');
    const existing = (det.servers || []).length
      ? `<div class="existing">Connexions existantes : ${det.servers.map(esc).join(', ')}</div>` : '';
    const blockedMsg = blocked ? `<div class="existing warn">${esc(det.blocked || 'Installez Claude Desktop, lancez-le une fois, puis rouvrez cette application.')}</div>` : '';
    // Fichiers de config que Claude ne lit pas (ancienne installation Store / classique)
    const strays = (det.strays || []).filter((s) => s.servers.length);
    const lost = [...new Set(strays.flatMap((s) => s.servers))].filter((n) => !(det.servers || []).includes(n));
    const strayMsg = lost.length
      ? `<div class="existing warn">⚠ Un ancien fichier de config, ignoré par Claude, contient : ${lost.map(esc).join(', ')}.
         <label class="inline-check"><input type="checkbox" data-import ${state.importStrays ? 'checked' : ''}> Les récupérer</label></div>` : '';
    card.innerHTML = `<div class="tick">✓</div><div class="name">${info.name}</div><div class="desc">${info.desc}</div>${badge}${existing}${strayMsg}${blockedMsg}`;
    const imp = card.querySelector('[data-import]');
    if (imp) {
      imp.addEventListener('click', (e) => e.stopPropagation());
      imp.addEventListener('change', () => { state.importStrays = imp.checked; });
      imp.closest('label').addEventListener('click', (e) => e.stopPropagation());
    }
    card.addEventListener('click', () => {
      if (blocked) return;
      if (state.targets.has(id)) state.targets.delete(id); else state.targets.add(id);
      renderTargets();
    });
    box.appendChild(card);
  }
  refreshStep1();
}

function validServerName() {
  return /^[A-Za-z0-9_-]{1,40}$/.test($('server-name').value.trim());
}

// Prévient si le nom choisi existe déjà dans un des outils sélectionnés (il serait remplacé)
function refreshStep1() {
  const name = $('server-name').value.trim();
  const clash = [...state.targets].filter((id) => (state.env.targets[id].servers || []).includes(name));
  const hint = $('name-hint');
  if (!validServerName()) {
    hint.className = 'hint err';
    hint.textContent = 'Lettres, chiffres, tirets et _ uniquement (pas d\'espace).';
  } else if (clash.length) {
    hint.className = 'hint warn';
    hint.innerHTML = `« ${esc(name)} » existe déjà dans ${clash.map((id) => TARGET_INFO[id].name).join(' et ')} : cette connexion sera <strong>remplacée</strong>. Pour en ajouter une nouvelle, choisissez un autre nom.`;
  } else {
    hint.className = 'hint';
    hint.innerHTML = 'Un nom parlant si plusieurs bases : <code>odoo-prod</code>, <code>odoo-test</code>.';
  }
  $('to-2').disabled = state.targets.size === 0 || !validServerName();
}

$('server-name').addEventListener('input', refreshStep1);
$('mode').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  state.mode = b.dataset.value;
  $('mode').querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
});
$('to-2').addEventListener('click', () => go(2));

// ---------------- Étape 2 : Odoo ----------------

function setStatus(el, cls, text) {
  el.className = 'status ' + (cls || '');
  el.textContent = text || '';
}

function currentDb() {
  return $('db').classList.contains('hidden') ? $('db-input').value.trim() : $('db').value;
}

function invalidateTest() {
  if (state.tested) setStatus($('test-status'), '', '');
  state.tested = false;
  refreshStep2();
}

function refreshStep2() {
  const filled = $('url').value.trim() && currentDb() && $('version').value && $('login').value.trim() && $('apikey').value.trim();
  $('test').disabled = !filled;
  $('to-3').disabled = !(filled && state.tested && $('consent').checked);
  const v = $('version').value;
  $('version-hint').textContent = v === '18'
    ? 'V18 : le mode XML-RPC sera ajouté automatiquement (ODOO_RPC_TRANSPORT).'
    : 'En V18, le mode XML-RPC est ajouté automatiquement.';
}

async function analyze() {
  const raw = $('url').value.trim();
  if (!raw) return;
  const st = $('analyze-status');
  setStatus(st, 'busy', 'Analyse en cours…');
  $('analyze').disabled = true;
  const r = await api.analyze(raw);
  $('analyze').disabled = false;
  if (!r.ok) {
    state.analyzed = null;
    setStatus(st, 'err', `Impossible de joindre Odoo à cette adresse (${r.error}). Vérifiez l'URL, ou renseignez la base et la version à la main.`);
    showDbInput();
    refreshStep2();
    return;
  }
  state.analyzed = r;
  $('url').value = r.url;
  if (r.major && [16, 17, 18, 19].includes(Number(r.major))) $('version').value = String(r.major);
  let msg = `Odoo ${r.serie || r.major} ${r.edition} détecté.`;
  if (r.dbs && r.dbs.length) {
    const sel = $('db');
    sel.innerHTML = r.dbs.map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join('');
    sel.classList.remove('hidden');
    $('db-input').classList.add('hidden');
    msg += r.dbs.length === 1 ? ' Base trouvée.' : ` ${r.dbs.length} bases trouvées : choisissez la bonne.`;
  } else {
    showDbInput();
    msg += ' Liste des bases non publiée par ce serveur : saisissez le nom technique.';
  }
  if (r.major && Number(r.major) < 16) msg += ' Attention : versions antérieures à la 16 non testées.';
  setStatus(st, 'ok', msg);
  invalidateTest();
}

function showDbInput() {
  $('db').classList.add('hidden');
  $('db-input').classList.remove('hidden');
}

async function testLogin() {
  const st = $('test-status');
  setStatus(st, 'busy', 'Connexion à Odoo…');
  $('test').disabled = true;
  const r = await api.testLogin({ url: $('url').value.trim(), db: currentDb(), login: $('login').value.trim(), apiKey: $('apikey').value.trim() });
  $('test').disabled = false;
  state.tested = !!r.ok;
  if (r.ok) setStatus(st, 'ok', `✓ Connecté en tant que ${r.name}.`);
  else if (r.reason === 'auth') setStatus(st, 'err', 'Refusé par Odoo : vérifiez le login, la clé API (non expirée) et le nom de la base.');
  else if (r.reason === 'db') setStatus(st, 'err', `${r.message} Utilisez le nom technique (bouton Analyser).`);
  else setStatus(st, 'err', `Erreur : ${r.message}`);
  refreshStep2();
}

$('analyze').addEventListener('click', analyze);
$('url').addEventListener('keydown', (e) => { if (e.key === 'Enter') analyze(); });
$('url').addEventListener('change', () => { if (!state.analyzed || state.analyzed.url !== $('url').value.trim()) analyze(); });
['db', 'db-input', 'version', 'login', 'apikey'].forEach((id) => $(id).addEventListener('input', invalidateTest));
$('db').addEventListener('change', invalidateTest);
$('consent').addEventListener('change', refreshStep2);
$('test').addEventListener('click', testLogin);
$('toggle-key').addEventListener('click', () => {
  const k = $('apikey');
  k.type = k.type === 'password' ? 'text' : 'password';
  $('toggle-key').textContent = k.type === 'password' ? 'Afficher' : 'Masquer';
});
$('to-3').addEventListener('click', () => go(3));

// ---------------- Étape 3 : installation ----------------

const STEP_LABELS = {
  prereq: 'Outils de base',
  uv: 'Outil uv (gestionnaire Python)',
  gemini: 'Gemini CLI',
  server: 'Python 3.12 et serveur MCP Odoo',
  verify: 'Démarrage du serveur et connexion à Odoo',
  'config-claude-desktop': 'Configuration de Claude Desktop',
  'config-claude-code': 'Configuration de Claude Code',
  'config-gemini-cli': 'Configuration de Gemini CLI',
  'config-github-copilot': 'Configuration de GitHub Copilot',
};

function payload() {
  return {
    targets: [...state.targets],
    serverName: $('server-name').value.trim(),
    importStrays: state.importStrays,
    mode: state.mode,
    url: $('url').value.trim(),
    db: currentDb(),
    major: Number($('version').value),
    login: $('login').value.trim(),
    apiKey: $('apikey').value.trim(),
  };
}

function prepareInstallScreen() {
  if (state.installing) return;
  const p = payload();
  const names = p.targets.map((t) => TARGET_INFO[t].name).join(', ');
  $('install-summary').innerHTML = `<strong>${esc(names)}</strong> → base <code>${esc(p.db)}</code> (Odoo ${p.major}), utilisateur <code>${esc(p.login)}</code>, ${p.mode === 'read' ? 'lecture seule' : 'lecture et écriture'}.`;
  // Déjà tout en place sur le poste (simple ajout d'une connexion) : on regroupe les étapes techniques
  const pr = state.prereqs;
  const geminiOk = !p.targets.includes('gemini-cli') || state.env.targets['gemini-cli'].installed;
  state.grouped = !!(pr && pr.uvx && pr.serverReady && geminiOk);
  const ids = [];
  if (state.grouped) ids.push('prereq');
  else {
    ids.push('uv');
    if (p.targets.includes('gemini-cli')) ids.push('gemini');
    ids.push('server');
  }
  ids.push('verify', ...p.targets.map((t) => `config-${t}`));
  state.steps = {};
  $('progress').innerHTML = ids.map((id) => {
    state.steps[id] = { status: 'pending', detail: '' };
    return `<li data-id="${id}"><div class="icon"></div><div><div class="label">${STEP_LABELS[id]}</div><div class="detail"></div></div></li>`;
  }).join('');
  if (state.grouped) setStepUi('prereq', 'done', 'uv, Python 3.12 et le serveur MCP sont déjà sur ce poste : rien à installer.');
  $('install-error').classList.add('hidden');
  $('install').textContent = state.grouped ? 'Ajouter la connexion' : "Lancer l'installation";
  $('install').disabled = false;
}

function setStepUi(id, status, detail) {
  const li = document.querySelector(`#progress li[data-id="${id}"]`);
  if (!li) return;
  li.className = status;
  li.querySelector('.icon').textContent = { done: '✓', error: '!', warning: '!' }[status] || '';
  li.querySelector('.detail').textContent = detail || (status === 'running' ? 'En cours…' : '');
}

api.onStep(({ id, status, detail }) => {
  state.steps[id] = { status, detail };
  // Étapes regroupées : on n'affiche que les problèmes, la ligne reste « déjà installé » sinon
  if (state.grouped && ['uv', 'gemini', 'server'].includes(id)) {
    if (status === 'error' || status === 'warning') { state.steps.prereq = { status, detail }; setStepUi('prereq', status, detail); }
    return;
  }
  const li = document.querySelector(`#progress li[data-id="${id}"]`);
  if (!li) return;
  li.className = status;
  li.querySelector('.icon').textContent = { done: '✓', error: '!', warning: '!' }[status] || '';
  li.querySelector('.detail').textContent = detail || (status === 'running' ? 'En cours…' : '');
});

api.onLog((line) => {
  state.log.push(line);
  if (state.log.length > 3000) state.log.splice(0, 1000);
  const pre = $('log');
  pre.textContent += line + '\n';
  if (pre.textContent.length > 200000) pre.textContent = pre.textContent.slice(-150000);
  pre.scrollTop = pre.scrollHeight;
});

async function install() {
  state.installing = true;
  $('install').disabled = true;
  $('back-2').disabled = true;
  $('copy-diag').classList.add('hidden');
  $('install-error').classList.add('hidden');
  $('log').textContent = '';
  state.log = [];
  prepareInstallScreen();
  $('install').disabled = true;
  $('install').textContent = state.grouped ? 'Ajout en cours…' : 'Installation en cours…';
  const res = await api.install(payload());
  state.installing = false;
  state.result = res;
  api.prereqs().then((pr) => { state.prereqs = pr; });
  $('back-2').disabled = false;
  if (res.ok) {
    showDone(res);
    go(4);
    return;
  }
  const failed = Object.entries(state.steps).find(([, s]) => s.status === 'error');
  $('install-error').textContent = res.error || (failed ? `Échec : ${STEP_LABELS[failed[0]]}. ${failed[1].detail}` : "L'installation n'a pas abouti.");
  $('install-error').classList.remove('hidden');
  $('copy-diag').classList.remove('hidden');
  $('log-box').open = true;
  $('install').textContent = 'Réessayer';
  $('install').disabled = false;
}

$('install').addEventListener('click', install);

// ---------------- Étape 4 : terminé ----------------

function showDone(res) {
  const p = payload();
  $('done-lead').textContent = `Odoo est connecté (${res.tools.length} outils disponibles). Il reste à relancer ${p.targets.length > 1 ? 'les outils' : "l'outil"} :`;
  const box = $('done-targets');
  box.innerHTML = '';
  for (const id of p.targets) {
    const t = res.targets[id] || {};
    const div = document.createElement('div');
    div.className = 'card-plain ' + (t.ok ? 'ok' : 'err');
    div.innerHTML = `<h3>${TARGET_INFO[id].name}</h3>
      <p>${esc(t.ok ? t.nextSteps : t.error)}</p>
      ${t.imported && t.imported.length ? `<p>Connexions récupérées depuis l'ancien fichier : ${t.imported.map(esc).join(', ')}.</p>` : ''}
      ${t.file ? `<div class="path">${esc(t.file)}${t.backup ? '<br>Ancienne version sauvegardée : ' + esc(t.backup) : ''}</div>` : ''}
      ${t.file ? '<button class="btn ghost" data-show>Afficher le fichier</button>' : ''}`;
    const b = div.querySelector('[data-show]');
    if (b) b.addEventListener('click', () => api.showItem(t.file));
    box.appendChild(div);
  }
  if (p.targets.includes('gemini-cli') && state.steps.gemini && state.steps.gemini.status === 'warning') {
    const div = document.createElement('div');
    div.className = 'card-plain err';
    div.innerHTML = `<h3>Gemini CLI à installer</h3><p>${esc(state.steps.gemini.detail)}</p><p>Commande : <code>npm install -g @google/gemini-cli</code></p>`;
    box.appendChild(div);
  }
  $('test-prompt').textContent = `Avec le MCP ${p.serverName}, dis-moi avec quel utilisateur tu es connecté et sur quelle société.`;
  $('tools-count').textContent = res.tools.length;
  $('tools').innerHTML = res.tools.map((t) => `<span>${esc(t)}</span>`).join('');
}

$('copy-prompt').addEventListener('click', async () => {
  await api.copy($('test-prompt').textContent);
  $('copy-prompt').textContent = 'Copié ✓';
  setTimeout(() => { $('copy-prompt').textContent = 'Copier'; }, 1500);
});

$('restart').addEventListener('click', () => {
  state.tested = false;
  state.result = null;
  $('apikey').value = '';
  $('server-name').value = '';
  $('consent').checked = false;
  setStatus($('test-status'), '', '');
  refreshEnv().then(() => { renderTargets(); go(1); $('server-name').focus(); });
});

// ---------------- Diagnostic ----------------

function diagnostic() {
  const p = payload();
  delete p.apiKey;
  const lines = [
    '=== Diagnostic Nalios MCP Installer ===',
    `Version app : ${state.env.version} · Système : ${state.env.platform}${state.env.sandbox ? ' · MODE TEST' : ''}`,
    `Date : ${new Date().toISOString()}`,
    `Paramètres : ${JSON.stringify(p)}`,
    `Odoo détecté : ${state.analyzed ? `${state.analyzed.serie} ${state.analyzed.edition}` : 'non'}`,
    'Outils détectés : ' + Object.values(state.env.targets).map((t) => `${t.label}=${t.installed ? 'oui' : 'non'}${t.variant ? ` (${t.variant})` : ''}`).join(', '),
    ...Object.values(state.env.targets).map((t) => `${t.label} : ${t.configPath}${t.blocked ? ` | bloqué : ${t.blocked}` : ''}${(t.strays || []).length ? ` | fichiers ignorés : ${t.strays.map((s) => `${s.file} [${s.servers.join(', ')}]`).join(' ; ')}` : ''}`),
    '--- Étapes ---',
    ...Object.entries(state.steps).map(([id, s]) => `${id}: ${s.status}${s.detail ? ' — ' + s.detail : ''}`),
    '--- Journal (fin) ---',
    ...state.log.slice(-200),
  ];
  return lines.join('\n');
}

async function copyDiag(btn) {
  await api.copy(diagnostic());
  const old = btn.textContent;
  btn.textContent = 'Copié ✓';
  setTimeout(() => { btn.textContent = old; }, 1500);
}
$('copy-diag').addEventListener('click', (e) => copyDiag(e.target));
$('copy-diag-2').addEventListener('click', (e) => copyDiag(e.target));

// ---------------- Démarrage ----------------

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function refreshEnv() {
  state.env = await api.envInfo();
}

// ---------------- Mise à jour de l'application ----------------

async function showUpdate() {
  const u = await api.checkUpdate();
  if (!u) return;
  $('update-title').textContent = `Version ${u.version} disponible`;
  $('update-text').textContent = state.env.platform === 'darwin'
    ? "Après le téléchargement, glissez l'application dans Applications pour remplacer l'ancienne."
    : "Elle remplacera cette fenêtre après le téléchargement. Ce qui est déjà saisi ici sera à ressaisir.";
  $('update').classList.remove('hidden');
}

$('update-btn').addEventListener('click', async () => {
  const btn = $('update-btn');
  btn.disabled = true;
  btn.textContent = 'Téléchargement…';
  $('update-page').classList.add('hidden');
  const r = await api.downloadUpdate();
  if (r.ok) {
    btn.textContent = 'Ouverture…';
    $('update-text').textContent = 'Ouverture dans quelques secondes.';
    return;
  }
  $('update-text').textContent = r.error;
  btn.disabled = false;
  btn.textContent = 'Réessayer';
  $('update-page').classList.remove('hidden');
});
$('update-page').addEventListener('click', () => api.updatePage());
api.onUpdateProgress((pct) => { $('update-btn').textContent = `Téléchargement ${pct} %`; });

(async function init() {
  await refreshEnv();
  $('app-version').textContent = 'v' + state.env.version;
  if (state.env.sandbox) {
    $('sandbox-banner').textContent = `MODE TEST — les configurations sont écrites dans ${state.env.sandbox}, pas dans le vrai profil.`;
    $('sandbox-banner').classList.remove('hidden');
    document.body.classList.add('has-banner');
  }
  // Présélection : les outils déjà installés
  for (const [id, t] of Object.entries(state.env.targets)) if (t.installed && t.preselect !== false) state.targets.add(id);
  renderTargets();
  refreshStep2();
  go(1);
  showUpdate();
  state.prereqs = await api.prereqs();
})();
