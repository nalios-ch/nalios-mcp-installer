# Nalios MCP Installer

Application de bureau (Windows / Mac) qui connecte un outil IA à une base Odoo via le serveur
[`mcp-server-odoo`](https://github.com/ivnvxd/mcp-server-odoo) 0.9.0, sans ligne de commande.

Outils pris en charge : **Claude Desktop** (installeur classique et Microsoft Store), **Claude Code**, **Gemini CLI**,
**GitHub Copilot** (VS Code et Copilot CLI, via `~/.copilot/mcp-config.json`).

Microsoft 365 Copilot et ChatGPT ne sont pas pris en charge : ils n'acceptent que des serveurs MCP hébergés en ligne.

## Télécharger

| Système | Lien (toujours la dernière version) |
|---|---|
| Windows | [Nalios-MCP-Installer-Windows.exe](https://github.com/nalios-ch/nalios-mcp-installer/releases/latest/download/Nalios-MCP-Installer-Windows.exe) |
| Mac (Apple Silicon : M1, M2…) | [Nalios-MCP-Installer-Mac-arm64.dmg](https://github.com/nalios-ch/nalios-mcp-installer/releases/latest/download/Nalios-MCP-Installer-Mac-arm64.dmg) |
| Mac (Intel) | [Nalios-MCP-Installer-Mac-x64.dmg](https://github.com/nalios-ch/nalios-mcp-installer/releases/latest/download/Nalios-MCP-Installer-Mac-x64.dmg) |

Rien à installer sous Windows : double-cliquez sur le fichier, l'application s'ouvre.

> **L'application n'est pas encore signée.**
> - **Windows** : SmartScreen affiche « Windows a protégé votre ordinateur » → *Informations complémentaires* → *Exécuter quand même*.
> - **Mac** : macOS refuse l'ouverture d'une app non notarisée. Après avoir glissé l'app dans Applications : clic droit sur l'app → *Ouvrir* → *Ouvrir*. Si macOS indique que l'app est « endommagée », lancer dans le Terminal : `xattr -cr "/Applications/Nalios MCP Installer.app"`.
> - La version Mac n'a pas encore été testée sur un poste réel.

## Ce que fait l'app

1. **Outil IA** : détecte les outils installés, choix du nom de la connexion et du mode (lecture/écriture ou lecture seule).
2. **Connexion Odoo** : à partir de l'URL, détecte la version et le nom technique de la base, puis teste le login et la clé API.
3. **Installation** :
   - installe uv (winget, sinon astral.sh) et Gemini CLI si besoin (Node.js LTS + npm) ;
   - pré-installe Python 3.12 et `mcp-server-odoo` ;
   - gère les réseaux d'entreprise : certificats système (`UV_SYSTEM_CERTS`), délai long, Python de python.org si GitHub est bloqué (`UV_PYTHON_DOWNLOADS=never`) ;
   - **démarre le serveur et vérifie la connexion à Odoo avant d'écrire quoi que ce soit** ;
   - écrit la config de chaque outil en gardant le reste du fichier (sauvegarde `.bak-date`, JSON illisible jamais écrasé).
4. **Terminé** : étapes suivantes, prompt de test, bouton « Copier le diagnostic » (sans la clé API).

En V18, `ODOO_RPC_TRANSPORT=xmlrpc` est ajouté automatiquement.

## Mises à jour

Au démarrage, l'app lit la dernière *release* GitHub. Si elle est plus récente et contient un fichier pour ce système,
un message propose de la télécharger : le fichier est contrôlé (SHA-256), enregistré dans Téléchargements, puis ouvert.
Sans réseau, l'app démarre normalement. Pour simuler une version plus ancienne : `NALIOS_MCP_FAKE_VERSION=0.1.0`.

## Développement

```powershell
npm install
npm test             # tests unitaires (sans Electron)
npm run start:test   # MODE TEST : configs écrites dans ./sandbox, pas dans le vrai profil
npm start            # mode réel : écrit dans les vraies configs du poste
```

## Publier une nouvelle version

1. Monter la version dans `package.json` (ex. `0.1.1`) et committer.
2. Pousser un tag :

```powershell
git tag v0.1.1
git push origin main v0.1.1
```

GitHub Actions construit Windows et Mac, puis crée la version dans *Releases*.
Les liens « Télécharger » ci-dessus pointent automatiquement vers la nouvelle version.

Construction locale : `npm run dist:win` (ou `npm run dist:mac` sur un Mac), résultat dans `dist/`.

Pour supprimer les avertissements Windows / Mac, il faudra un certificat de signature de code
(Windows) et un compte Apple Developer (Mac).

## Structure

- `main.js` / `preload.js` : processus principal Electron, IPC.
- `lib/odoo.js` : détection version / bases, test de la clé API (XML-RPC).
- `lib/system.js` : uv, Python, Gemini CLI, pré-installation, vérification du serveur (protocole MCP).
- `lib/targets.js` : emplacements et format de config par outil.
- `lib/installer.js` : orchestration.
- `lib/update.js` : nouvelle version disponible, téléchargement contrôlé.
- `renderer/` : interface.
