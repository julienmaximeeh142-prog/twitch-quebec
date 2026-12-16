#!/usr/bin/env node
/**
 * Relève les chaînes québécoises et écrit docs/data/etat.json.
 *
 * Une seule requête vers StreamQC par exécution. Si TWITCH_CLIENT_ID et
 * TWITCH_CLIENT_SECRET sont définis, l'état « en direct » vient de l'API
 * Helix (titre, spectateurs, durée, miniature). Sinon, il vient de StreamQC.
 *
 * Aucun secret n'est écrit dans le JSON.
 */

import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..');
const GRAINE = join(RACINE, 'data', 'graine.json');
const SORTIE_DEFAUT = join(RACINE, 'docs', 'data', 'etat.json');
const PAGE_STREAMQC = 'https://streamqc.ca/streamers';
const AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const FUSEAU = 'America/Toronto';
const NOTE_SANS_HELIX =
  'Le titre, le nombre de spectateurs et la durée apparaissent quand l’API Twitch est configurée. Pour l’instant, le direct et la catégorie viennent de StreamQC; la miniature est celle de Twitch lorsqu’elle est disponible.';
const NOTE_ABONNES =
  'Abonnés : relevé TwitchTracker du 16 décembre 2026, seulement pour les chaînes où le chiffre est connu. Les autres ne sont pas estimées.';

function argumentsCli() {
  const opts = { html: null, sortie: SORTIE_DEFAUT };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--html') {
      opts.html = argv[i + 1];
      i += 1;
    } else if (arg === '--sortie') {
      opts.sortie = argv[i + 1];
      i += 1;
    } else {
      throw new Error(`Argument inconnu : ${arg}`);
    }
  }
  if (argv.includes('--html') && !opts.html) throw new Error('Chemin manquant après --html.');
  if (argv.includes('--sortie') && !opts.sortie) throw new Error('Chemin manquant après --sortie.');
  return opts;
}

function secret(nom) {
  const valeur = (process.env[nom] || '').trim();
  return valeur || null;
}

function nombre(valeur) {
  return typeof valeur === 'number' && Number.isFinite(valeur) ? valeur : null;
}

function texte(valeur) {
  const propre = String(valeur ?? '').replace(/\s+/g, ' ').trim();
  return propre || null;
}

function miniaturePublique(login) {
  return `https://static-cdn.jtvnw.net/previews-ttv/live_user_${login}-640x360.jpg`;
}

function decoderChaineJs(source, indexGuillemet) {
  let i = indexGuillemet + 1;
  let texte = '';
  while (i < source.length) {
    const c = source[i];
    if (c === '\\') {
      const n = source[i + 1];
      if (n === 'n') texte += '\n';
      else if (n === 'r') texte += '\r';
      else if (n === 't') texte += '\t';
      else if (n === 'b') texte += '\b';
      else if (n === 'f') texte += '\f';
      else if (n === 'u') {
        const hex = source.slice(i + 2, i + 6);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
          throw new Error('Échappement Unicode invalide dans la page StreamQC.');
        }
        texte += String.fromCharCode(parseInt(hex, 16));
        i += 6;
        continue;
      } else if (n === undefined) {
        throw new Error('Chaîne JavaScript tronquée dans la page StreamQC.');
      } else {
        texte += n;
      }
      i += 2;
      continue;
    }
    if (c === '"') return { texte, fin: i };
    texte += c;
    i += 1;
  }
  throw new Error('Chaîne JavaScript non terminée dans la page StreamQC.');
}

function extraireVol(html) {
  const aiguille = 'self.__next_f.push([1,"';
  let curseur = 0;
  let vol = '';
  let morceaux = 0;
  while (curseur < html.length) {
    const a = html.indexOf(aiguille, curseur);
    if (a < 0) break;
    const decode = decoderChaineJs(html, a + aiguille.length - 1);
    vol += decode.texte;
    curseur = decode.fin + 1;
    morceaux += 1;
  }
  if (morceaux === 0) {
    throw new Error('Charge utile introuvable dans la page StreamQC (format de la page modifié?).');
  }
  return vol;
}

function extraireTableau(texte, clef) {
  const marqueur = `"${clef}":`;
  const debutClef = texte.indexOf(marqueur);
  if (debutClef < 0) throw new Error(`Tableau « ${clef} » introuvable dans StreamQC.`);
  const debut = texte.indexOf('[', debutClef + marqueur.length);
  if (debut < 0) throw new Error(`Tableau « ${clef} » mal formé.`);

  let profondeur = 0;
  let dansChaine = false;
  let echappe = false;
  for (let i = debut; i < texte.length; i += 1) {
    const c = texte[i];
    if (dansChaine) {
      if (echappe) echappe = false;
      else if (c === '\\') echappe = true;
      else if (c === '"') dansChaine = false;
      continue;
    }
    if (c === '"') dansChaine = true;
    else if (c === '[') profondeur += 1;
    else if (c === ']') {
      profondeur -= 1;
      if (profondeur === 0) return JSON.parse(texte.slice(debut, i + 1));
    }
  }
  throw new Error(`Tableau « ${clef} » non fermé.`);
}

function analyserStreamQC(html) {
  if (!html || html.length < 100_000 || /just a moment|cf-challenge|challenge-platform|performing security verification/i.test(html.slice(0, 4000))) {
    throw new Error('StreamQC n’a pas renvoyé l’annuaire (pare-feu ou page inattendue).');
  }
  const bruts = extraireTableau(extraireVol(html), 'streamers');
  if (!Array.isArray(bruts) || bruts.length < 500) {
    throw new Error(`Extraction douteuse : ${bruts?.length ?? 0} chaînes (on attend l’annuaire complet).`);
  }
  return bruts;
}

async function lireGraine() {
  const json = JSON.parse(await readFile(GRAINE, 'utf8'));
  if (!Array.isArray(json.streamers)) throw new Error('data/graine.json est illisible.');
  return json;
}

function abonnesDeLaGraine(graine) {
  const carte = new Map();
  for (const s of graine.streamers) {
    const total = s.twitchtracker_30j?.abonnes_total;
    if (typeof total === 'number') carte.set(String(s.login).toLowerCase(), total);
  }
  return carte;
}

function chaineDepuisBrut(brut, abonnes) {
  const login = String(brut.slug || '').trim().toLowerCase();
  if (!login) throw new Error('Chaîne StreamQC sans identifiant.');
  const jeux = brut.stats?.gameBreakdown;
  const habituel = Array.isArray(jeux) && jeux[0]?.game ? texte(jeux[0].game) : null;
  const jeuDirect = brut.live?.game ? texte(brut.live.game) : null;
  const enDirect = Boolean(brut.live);
  return {
    login,
    nom: texte(brut.displayName) || login,
    avatar: brut.avatarUrl || null,
    categorie: habituel || 'Non classée',
    moyenne: nombre(brut.stats?.avgViewers),
    sommet_30j: nombre(brut.stats?.peakViewers),
    sommet: nombre(brut.stats?.allTime?.peakViewers),
    abonnes: abonnes.has(login) ? abonnes.get(login) : null,
    en_direct: enDirect,
    jeu: enDirect ? jeuDirect : null,
    titre: null,
    spectateurs: null,
    debut: null,
    miniature: enDirect ? miniaturePublique(login) : null,
  };
}

async function commandeExiste(commande) {
  return new Promise((resolve) => {
    const enfant = spawn('sh', ['-c', `command -v ${commande}`], { stdio: 'ignore' });
    enfant.on('exit', (code) => resolve(code === 0));
    enfant.on('error', () => resolve(false));
  });
}

async function htmlViaChrome() {
  let binaire = null;
  for (const candidat of [process.env.CHROME_PATH, 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
    if (!candidat) continue;
    if (candidat.includes('/') || await commandeExiste(candidat)) {
      binaire = candidat;
      break;
    }
  }
  if (!binaire) throw new Error('Aucun navigateur disponible pour passer le pare-feu de StreamQC.');

  const profil = await mkdtemp(join(tmpdir(), 'streamqc-'));
  const port = 9333;
  const chrome = spawn(binaire, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profil}`,
    'about:blank',
  ], { stdio: 'ignore' });

  try {
    let version = null;
    for (let essai = 0; essai < 40; essai += 1) {
      await new Promise((r) => setTimeout(r, 150));
      try {
        version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
        break;
      } catch { /* Chrome démarre encore */ }
    }
    if (!version?.webSocketDebuggerUrl) throw new Error('Chrome n’a pas ouvert le port de débogage.');

    const cree = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
    const cible = await cree.json();
    const ws = new WebSocket(cible.webSocketDebuggerUrl);
    let identifiant = 0;
    const attente = new Map();
    const envoyer = (method, params = {}) => {
      const id = identifiant + 1;
      identifiant = id;
      return new Promise((resolve, reject) => {
        attente.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });
    };
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (!msg.id || !attente.has(msg.id)) return;
      const { resolve, reject } = attente.get(msg.id);
      attente.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message || 'erreur Chrome'));
      else resolve(msg.result);
    });
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve);
      ws.addEventListener('error', () => reject(new Error('Connexion à Chrome impossible.')));
    });

    await envoyer('Page.enable');
    await envoyer('Network.setUserAgentOverride', { userAgent: AGENT });
    await envoyer('Page.navigate', { url: PAGE_STREAMQC });

    let html = '';
    const debut = Date.now();
    while (Date.now() - debut < 25_000) {
      await new Promise((r) => setTimeout(r, 500));
      const evalHtml = await envoyer('Runtime.evaluate', {
        expression: 'document.documentElement ? document.documentElement.outerHTML : ""',
        returnByValue: true,
      });
      html = evalHtml.result?.value || '';
      if (html.length > 200_000 && !/just a moment|performing security verification|challenge-platform/i.test(html.slice(0, 5000))) {
        break;
      }
    }
    ws.close();
    if (html.length < 200_000) {
      throw new Error(`Chrome n’a pas obtenu l’annuaire StreamQC (${html.length} octets).`);
    }
    return html;
  } finally {
    chrome.kill('SIGKILL');
    await rm(profil, { recursive: true, force: true }).catch(() => {});
  }
}

async function obtenirStreamQC(cheminHtml) {
  if (cheminHtml) {
    const html = await readFile(cheminHtml, 'utf8');
    return analyserStreamQC(html);
  }
  let erreurDirecte;
  try {
    const reponse = await fetch(PAGE_STREAMQC, {
      headers: {
        'User-Agent': AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'fr-CA,fr;q=0.9,en;q=0.8',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(30_000),
    });
    const html = await reponse.text();
    if (!reponse.ok) {
      throw new Error(`StreamQC a répondu ${reponse.status} (${html.length} octets).`);
    }
    return analyserStreamQC(html);
  } catch (erreur) {
    erreurDirecte = erreur;
    console.error(`Requête directe refusée (${erreur.message}). Ouverture unique de la page dans Chrome.`);
  }
  try {
    return analyserStreamQC(await htmlViaChrome());
  } catch (erreur) {
    throw new Error(`${erreurDirecte.message} Puis : ${erreur.message}`);
  }
}

async function jetonHelix(identifiant, secretClient) {
  const reponse = await fetch('https://id.twitch.tv/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: identifiant,
      client_secret: secretClient,
      grant_type: 'client_credentials',
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const corps = await reponse.json().catch(() => ({}));
  if (!reponse.ok || !corps.access_token) {
    throw new Error(`Jeton Twitch refusé (HTTP ${reponse.status}). Vérifiez les secrets du dépôt.`);
  }
  return corps.access_token;
}

async function directsHelix(identifiant, jeton, logins) {
  const directs = new Map();
  const entetes = {
    'Client-Id': identifiant,
    Authorization: `Bearer ${jeton}`,
  };
  for (let i = 0; i < logins.length; i += 100) {
    const lot = logins.slice(i, i + 100);
    let curseur = null;
    for (let page = 0; page < 5; page += 1) {
      const url = new URL('https://api.twitch.tv/helix/streams');
      for (const login of lot) url.searchParams.append('user_login', login);
      url.searchParams.set('first', '100');
      if (curseur) url.searchParams.set('after', curseur);
      const reponse = await fetch(url, { headers: entetes, signal: AbortSignal.timeout(20_000) });
      const corps = await reponse.json().catch(() => ({}));
      if (!reponse.ok || !Array.isArray(corps.data)) {
        throw new Error(`Helix /streams a répondu ${reponse.status}.`);
      }
      for (const flux of corps.data) {
        const login = String(flux.user_login || '').toLowerCase();
        if (!login) continue;
        const jeu = texte(flux.game_name);
        const titre = texte(flux.title);
        let miniature = flux.thumbnail_url ? String(flux.thumbnail_url) : null;
        if (miniature) {
          miniature = miniature.replace('{width}', '640').replace('{height}', '360');
        }
        directs.set(login, {
          jeu,
          titre,
          spectateurs: nombre(flux.viewer_count),
          debut: flux.started_at || null,
          miniature: miniature || miniaturePublique(login),
        });
      }
      const suivant = corps.pagination?.cursor;
      if (!suivant || corps.data.length === 0) break;
      curseur = suivant;
    }
  }
  return directs;
}

function appliquerHelix(chaines, directs) {
  for (const chaine of chaines) {
    const direct = directs.get(chaine.login);
    if (direct) {
      chaine.en_direct = true;
      chaine.jeu = direct.jeu;
      chaine.titre = direct.titre;
      chaine.spectateurs = direct.spectateurs;
      chaine.debut = direct.debut;
      chaine.miniature = direct.miniature || miniaturePublique(chaine.login);
    } else {
      chaine.en_direct = false;
      chaine.jeu = null;
      chaine.titre = null;
      chaine.spectateurs = null;
      chaine.debut = null;
      chaine.miniature = null;
    }
  }
}

async function lirePrecedent(chemin) {
  try {
    const data = JSON.parse(await readFile(chemin, 'utf8'));
    if (!Array.isArray(data.chaines) || data.chaines.length < 500) return null;
    return data.chaines.map((chaine) => ({ ...chaine }));
  } catch {
    return null;
  }
}

function verifier(chaines, sourceAnnuaire) {
  if (!Array.isArray(chaines) || chaines.length === 0) {
    throw new Error('Aucune chaîne à écrire.');
  }
  if (sourceAnnuaire === 'streamqc' && chaines.length < 500) {
    throw new Error(`Seulement ${chaines.length} chaînes : fichier non écrit.`);
  }
  const vus = new Set();
  for (const chaine of chaines) {
    if (!chaine.login || !chaine.nom) throw new Error('Chaîne incomplète.');
    if (vus.has(chaine.login)) throw new Error(`Identifiant en double : ${chaine.login}`);
    vus.add(chaine.login);
  }
}

async function main() {
  const opts = argumentsCli();
  const identifiant = secret('TWITCH_CLIENT_ID');
  const secretClient = secret('TWITCH_CLIENT_SECRET');
  const helixDemande = Boolean(identifiant && secretClient);
  if ((identifiant && !secretClient) || (!identifiant && secretClient)) {
    console.error('Un seul secret Twitch est défini. Les deux sont requis; le direct viendra de StreamQC si possible.');
  }

  const graine = await lireGraine();
  const abonnes = abonnesDeLaGraine(graine);

  let bruts = null;
  try {
    bruts = await obtenirStreamQC(opts.html);
    console.error(`StreamQC : ${bruts.length} chaînes.`);
  } catch (erreur) {
    console.error(`StreamQC indisponible : ${erreur.message}`);
  }

  let chaines;
  let sourceAnnuaire;
  if (bruts) {
    chaines = bruts.map((brut) => chaineDepuisBrut(brut, abonnes));
    sourceAnnuaire = 'streamqc';
  } else {
    const precedent = await lirePrecedent(opts.sortie);
    if (precedent && helixDemande) {
      chaines = precedent;
      sourceAnnuaire = 'precedent';
      console.error('Annuaire précédent conservé; seul le direct sera rafraîchi via Twitch.');
    } else if (!precedent && helixDemande) {
      chaines = graine.streamers.map((s) => chaineDepuisBrut({
        slug: s.login,
        displayName: s.nom,
        avatarUrl: null,
        live: null,
        stats: {
          avgViewers: s.streamqc?.moyenne_spectateurs_30j ?? null,
          peakViewers: s.streamqc?.sommet_30j ?? null,
          allTime: { peakViewers: s.streamqc?.sommet_carriere ?? null },
          gameBreakdown: s.categorie ? [{ game: s.categorie }] : [],
        },
      }, abonnes));
      sourceAnnuaire = 'graine';
      console.error('Repli sur la graine de 150 chaînes, faute d’annuaire StreamQC.');
    } else {
      console.error('Rien à publier : StreamQC est injoignable et l’API Twitch n’est pas configurée. Le fichier existant est laissé tel quel.');
      process.exit(1);
    }
  }

  let sourceDirect = 'streamqc';
  if (helixDemande) {
    try {
      const jeton = await jetonHelix(identifiant, secretClient);
      const directs = await directsHelix(identifiant, jeton, chaines.map((c) => c.login));
      appliquerHelix(chaines, directs);
      sourceDirect = 'helix';
      console.error(`Twitch Helix : ${directs.size} chaînes en direct.`);
    } catch (erreur) {
      console.error(`Helix inutilisable : ${erreur.message}`);
      if (sourceAnnuaire !== 'streamqc') {
        console.error('Ni StreamQC ni Helix n’ont fourni un direct frais. Fichier non modifié.');
        process.exit(1);
      }
      sourceDirect = 'streamqc';
    }
  }

  chaines.sort((a, b) => a.login.localeCompare(b.login, 'en'));
  verifier(chaines, sourceAnnuaire);

  const enDirect = chaines.filter((c) => c.en_direct).length;
  const etat = {
    mise_a_jour: new Date().toISOString(),
    fuseau: FUSEAU,
    source_annuaire: sourceAnnuaire,
    source_direct: sourceDirect,
    nb_chaines: chaines.length,
    nb_en_direct: enDirect,
    abonnes_note: NOTE_ABONNES,
    note: sourceDirect === 'helix' ? null : NOTE_SANS_HELIX,
    chaines,
  };

  await mkdir(dirname(opts.sortie), { recursive: true });
  const temporaire = `${opts.sortie}.tmp`;
  await writeFile(temporaire, `${JSON.stringify(etat, null, 2)}\n`);
  await rename(temporaire, opts.sortie);

  const origineDirect = sourceDirect === 'helix' ? 'Twitch Helix' : 'StreamQC';
  console.log(`${sourceAnnuaire} · ${chaines.length} chaînes · ${enDirect} en direct · direct via ${origineDirect}`);
}

main().catch((erreur) => {
  console.error(erreur.message || erreur);
  process.exit(1);
});
