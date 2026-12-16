const nf = new Intl.NumberFormat('fr-CA');
const nfPetit = new Intl.NumberFormat('fr-CA', { maximumFractionDigits: 1 });
const horloge = new Intl.DateTimeFormat('fr-CA', {
  timeZone: 'America/Toronto',
  dateStyle: 'long',
  timeStyle: 'short',
});

const TRI_TEXTE = new Set(['nom', 'categorie']);

const etatUi = {
  donnees: null,
  q: '',
  categorie: '',
  tri: 'sommet',
  ordre: 'desc',
  direct: {
    q: '',
    categorie: '',
    tri: 'spectateurs',
    ordre: 'desc',
  },
  colonnes: colonnesVides(),
};

function colonnesVides() {
  return {
    nom: '',
    categorie: '',
    etat: '',
    spectateursMin: null,
    spectateursMax: null,
    moyenneMin: null,
    moyenneMax: null,
    sommet30Min: null,
    sommet30Max: null,
    sommetMin: null,
    sommetMax: null,
    abonnesMin: null,
    abonnesMax: null,
  };
}

const $ = (id) => document.getElementById(id);

function norm(texte) {
  return String(texte || '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

function esc(texte) {
  return String(texte ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

function initiales(nom) {
  const lettres = String(nom || '').replace(/[^\p{L}\p{N}]/gu, '');
  return (lettres.slice(0, 2) || '?').toUpperCase();
}

function formaterNombre(valeur) {
  if (valeur == null || Number.isNaN(valeur)) return '—';
  if (Math.abs(valeur) >= 100) return nf.format(Math.round(valeur));
  return nfPetit.format(valeur);
}

function formaterDuree(iso) {
  const debut = new Date(iso).getTime();
  if (Number.isNaN(debut)) return '';
  const minutes = Math.max(0, Math.floor((Date.now() - debut) / 60000));
  const heures = Math.floor(minutes / 60);
  const reste = minutes % 60;
  if (heures <= 0) return `${reste} min`;
  return `${heures} h ${String(reste).padStart(2, '0')}`;
}

function lienTwitch(login) {
  return `https://twitch.tv/${encodeURIComponent(login)}`;
}

function calerEntete() {
  const entete = document.querySelector('.entete');
  if (entete) document.documentElement.style.setProperty('--entete', `${entete.offsetHeight}px`);
  const ligne = document.querySelector('thead tr.entetes');
  if (ligne) document.documentElement.style.setProperty('--ligne-entete', `${ligne.offsetHeight}px`);
}

function comparerNombre(a, b, ordre) {
  const aManque = a == null || Number.isNaN(a);
  const bManque = b == null || Number.isNaN(b);
  if (aManque && bManque) return 0;
  if (aManque) return 1;
  if (bManque) return -1;
  return ordre === 'asc' ? a - b : b - a;
}

function comparer(a, b) {
  let resultat;
  if (TRI_TEXTE.has(etatUi.tri)) {
    resultat = String(a[etatUi.tri] || '').localeCompare(String(b[etatUi.tri] || ''), 'fr-CA', { sensitivity: 'base' });
    if (etatUi.ordre === 'desc') resultat = -resultat;
  } else {
    resultat = comparerNombre(a[etatUi.tri], b[etatUi.tri], etatUi.ordre);
  }
  if (resultat === 0) {
    resultat = a.nom.localeCompare(b.nom, 'fr-CA', { sensitivity: 'base' });
  }
  return resultat;
}

function passeRecherche(chaine) {
  if (!etatUi.q) return true;
  return norm(chaine.nom).includes(etatUi.q) || norm(chaine.login).includes(etatUi.q);
}

function passeCategorie(chaine) {
  if (!etatUi.categorie) return true;
  return chaine.categorie === etatUi.categorie;
}

function lireBorne(valeur) {
  const propre = String(valeur ?? '').trim().replace(',', '.');
  if (!propre) return null;
  const nombreLu = Number(propre);
  return Number.isFinite(nombreLu) ? nombreLu : null;
}

function passeBorne(valeur, min, max) {
  if (min == null && max == null) return true;
  if (valeur == null || Number.isNaN(valeur)) return false;
  if (min != null && valeur < min) return false;
  if (max != null && valeur > max) return false;
  return true;
}

function passeColonnes(chaine) {
  const c = etatUi.colonnes;
  if (c.nom) {
    const q = norm(c.nom);
    if (!norm(chaine.nom).includes(q) && !norm(chaine.login).includes(q)) return false;
  }
  if (c.categorie && !norm(chaine.categorie).includes(norm(c.categorie))) return false;
  if (c.etat === 'direct' && !chaine.en_direct) return false;
  if (c.etat === 'hors' && chaine.en_direct) return false;
  if (!passeBorne(chaine.spectateurs, c.spectateursMin, c.spectateursMax)) return false;
  if (!passeBorne(chaine.moyenne, c.moyenneMin, c.moyenneMax)) return false;
  if (!passeBorne(chaine.sommet_30j, c.sommet30Min, c.sommet30Max)) return false;
  if (!passeBorne(chaine.sommet, c.sommetMin, c.sommetMax)) return false;
  if (!passeBorne(chaine.abonnes, c.abonnesMin, c.abonnesMax)) return false;
  return true;
}

function remplirSelect(select, valeurs, courante) {
  const uniques = [...new Set(valeurs.filter(Boolean))];
  uniques.sort((a, b) => a.localeCompare(b, 'fr-CA', { sensitivity: 'base' }));
  select.replaceChildren(new Option('Toutes les catégories', ''));
  for (const valeur of uniques) select.add(new Option(valeur, valeur));
  select.value = uniques.includes(courante) ? courante : '';
  return select.value;
}

function remplirCategories(chaines) {
  const categories = chaines.map((c) => c.categorie);
  etatUi.categorie = remplirSelect($('categorie'), categories, etatUi.categorie);
  const liste = $('liste-categories');
  const uniques = [...new Set(categories.filter(Boolean))];
  uniques.sort((a, b) => a.localeCompare(b, 'fr-CA', { sensitivity: 'base' }));
  liste.replaceChildren(...uniques.map((valeur) => {
    const option = document.createElement('option');
    option.value = valeur;
    return option;
  }));
  const enDirect = chaines.filter((c) => c.en_direct);
  etatUi.direct.categorie = remplirSelect(
    $('categorie-direct'),
    enDirect.flatMap((c) => [c.jeu, c.categorie]),
    etatUi.direct.categorie,
  );
}

function dureeMs(chaine) {
  if (!chaine.debut) return null;
  const debut = new Date(chaine.debut).getTime();
  if (Number.isNaN(debut)) return null;
  return Math.max(0, Date.now() - debut);
}

function comparerDirect(a, b) {
  const { tri, ordre } = etatUi.direct;
  let resultat;
  if (tri === 'nom') {
    resultat = a.nom.localeCompare(b.nom, 'fr-CA', { sensitivity: 'base' });
    if (ordre === 'desc') resultat = -resultat;
  } else if (tri === 'duree') {
    resultat = comparerNombre(dureeMs(a), dureeMs(b), ordre);
  } else {
    resultat = comparerNombre(a[tri], b[tri], ordre);
  }
  if (resultat === 0) resultat = a.nom.localeCompare(b.nom, 'fr-CA', { sensitivity: 'base' });
  return resultat;
}

function passeFiltreDirect(chaine) {
  if (!chaine.en_direct) return false;
  if (etatUi.direct.q) {
    const q = etatUi.direct.q;
    if (!norm(chaine.nom).includes(q) && !norm(chaine.login).includes(q)) return false;
  }
  if (etatUi.direct.categorie) {
    const voulu = etatUi.direct.categorie;
    if (chaine.jeu !== voulu && chaine.categorie !== voulu) return false;
  }
  return true;
}

function rendreFraicheur(donnees) {
  const el = $('fraicheur');
  const date = new Date(donnees.mise_a_jour);
  if (Number.isNaN(date.getTime())) {
    el.textContent = 'Dernière mise à jour : inconnue';
    return;
  }
  el.textContent = `Dernière mise à jour : ${horloge.format(date)} (heure de Toronto)`;
}

function rendreDirect(chaines) {
  const total = chaines.filter((c) => c.en_direct);
  const enDirect = total.filter(passeFiltreDirect).sort(comparerDirect);
  const filtreActif = Boolean(etatUi.direct.q || etatUi.direct.categorie);

  if (!filtreActif) {
    $('compte-direct').textContent = total.length === 1
      ? '1 chaîne en direct'
      : `${nf.format(total.length)} chaînes en direct`;
  } else {
    $('compte-direct').textContent = `${nf.format(enDirect.length)} sur ${nf.format(total.length)}`;
  }

  const grille = $('grille');
  if (enDirect.length === 0) {
    const message = total.length === 0
      ? 'Personne n’est en direct pour le moment.'
      : 'Aucune chaîne en direct ne correspond.';
    grille.innerHTML = `<p class="vide">${message}</p>`;
    return;
  }

  grille.innerHTML = enDirect.map((chaine) => {
    const bits = [];
    if (chaine.spectateurs != null) bits.push(`${formaterNombre(chaine.spectateurs)} spectateurs`);
    const duree = chaine.debut ? `<span data-debut="${esc(chaine.debut)}">${esc(formaterDuree(chaine.debut))}</span>` : '';
    if (duree) bits.push(duree);
    const titre = chaine.titre ? `<p class="titre-flux">${esc(chaine.titre)}</p>` : '';
    const jeu = chaine.jeu ? `<p class="jeu">${esc(chaine.jeu)}</p>` : '';
    const meta = bits.length ? `<p class="meta">${bits.join(' · ')}</p>` : '';
    const lettres = esc(initiales(chaine.nom));
    const image = chaine.miniature
      ? `<img alt="" src="${esc(chaine.miniature)}" data-avatar="${esc(chaine.avatar || '')}" data-initiales="${lettres}">`
      : '';
    const avatar = chaine.avatar
      ? `<img class="avatar-direct" alt="" src="${esc(chaine.avatar)}" data-initiales="${lettres}">`
      : `<span class="avatar-direct avatar-direct-secours" aria-hidden="true">${lettres}</span>`;
    return `<a class="carte" href="${esc(lienTwitch(chaine.login))}">
      <div class="visuel">
        <span class="initiales">${lettres}</span>
        ${image}
        <span class="pastille">En direct</span>
      </div>
      <div class="carte-corps">
        ${avatar}
        <div class="carte-texte">
          <h3>${esc(chaine.nom)}</h3>
          ${titre}${jeu}${meta}
        </div>
      </div>
    </a>`;
  }).join('');
}

function rendreAnnuaire(chaines) {
  const liste = chaines.filter((c) => passeRecherche(c) && passeCategorie(c) && passeColonnes(c)).sort(comparer);
  $('compte-annuaire').textContent = liste.length === 1
    ? '1 chaîne'
    : `${nf.format(liste.length)} chaînes`;

  const vide = $('vide-annuaire');
  vide.hidden = liste.length !== 0;

  $('corps').innerHTML = liste.map((chaine) => {
    const lettres = esc(initiales(chaine.nom));
    const avatar = chaine.avatar
      ? `<img class="avatar" alt="" src="${esc(chaine.avatar)}" data-initiales="${lettres}">`
      : `<span class="avatar-secours" aria-hidden="true">${lettres}</span>`;
    const point = chaine.en_direct ? '<span class="dot" title="En direct"></span>' : '';
    let spectateurs;
    if (chaine.en_direct && chaine.spectateurs != null) spectateurs = formaterNombre(chaine.spectateurs);
    else if (chaine.en_direct) spectateurs = 'En direct';
    else spectateurs = '<span class="hors">Hors ligne</span>';
    return `<tr>
      <th scope="row"><a class="qui" href="${esc(lienTwitch(chaine.login))}">${avatar}<span>${point}${esc(chaine.nom)}<small>${esc(chaine.login)}</small></span></a></th>
      <td class="categorie-cell">${esc(chaine.categorie)}</td>
      <td class="num">${spectateurs}</td>
      <td class="num">${formaterNombre(chaine.moyenne)}</td>
      <td class="num">${formaterNombre(chaine.sommet_30j)}</td>
      <td class="num">${formaterNombre(chaine.sommet)}</td>
      <td class="num">${formaterNombre(chaine.abonnes)}</td>
    </tr>`;
  }).join('');

  document.querySelectorAll('thead tr.entetes th').forEach((th) => {
    const bouton = th.querySelector('button');
    const clef = bouton?.dataset.tri;
    if (!clef) return;
    if (clef !== etatUi.tri) th.setAttribute('aria-sort', 'none');
    else th.setAttribute('aria-sort', etatUi.ordre === 'asc' ? 'ascending' : 'descending');
  });
}

function rendreSources(donnees) {
  const direct = donnees.source_direct === 'helix' ? 'Twitch' : 'StreamQC';
  const annuaire = donnees.source_annuaire === 'streamqc'
    ? 'StreamQC'
    : 'le dernier annuaire enregistré';
  $('sources').textContent = `Annuaire : ${annuaire}. Direct : ${direct}.`;
}

function rendre() {
  const donnees = etatUi.donnees;
  if (!donnees) return;
  const chaines = donnees.chaines || [];
  rendreFraicheur(donnees);
  const note = $('note');
  if (donnees.note) {
    note.hidden = false;
    note.textContent = donnees.note;
  } else {
    note.hidden = true;
    note.textContent = '';
  }
  $('note-abonnes').textContent = donnees.abonnes_note || '';
  rendreDirect(chaines);
  rendreAnnuaire(chaines);
  rendreSources(donnees);
  calerEntete();
}

function mettreAJourFiltres(evenement) {
  const champ = evenement.target;
  if (!champ.dataset || !champ.dataset.filtre) return;
  const clef = champ.dataset.filtre;
  if (clef === 'nom' || clef === 'categorie' || clef === 'etat') {
    etatUi.colonnes[clef] = champ.value.trim();
  } else {
    etatUi.colonnes[clef] = lireBorne(champ.value);
  }
  rendreAnnuaire(etatUi.donnees.chaines);
}

function reinitialiserFiltres() {
  etatUi.q = '';
  etatUi.categorie = '';
  etatUi.colonnes = colonnesVides();
  $('recherche').value = '';
  $('categorie').value = '';
  document.querySelectorAll('[data-filtre]').forEach((champ) => { champ.value = ''; });
  rendreAnnuaire(etatUi.donnees.chaines);
}

function ordreParDefaut(tri) {
  return TRI_TEXTE.has(tri) ? 'asc' : 'desc';
}

function brancher() {
  $('recherche-direct').addEventListener('input', (evenement) => {
    etatUi.direct.q = norm(evenement.target.value.trim());
    rendreDirect(etatUi.donnees.chaines);
  });
  $('categorie-direct').addEventListener('change', (evenement) => {
    etatUi.direct.categorie = evenement.target.value;
    rendreDirect(etatUi.donnees.chaines);
  });
  $('tri-direct').addEventListener('change', (evenement) => {
    etatUi.direct.tri = evenement.target.value;
    etatUi.direct.ordre = ordreParDefaut(etatUi.direct.tri);
    $('ordre-direct').value = etatUi.direct.ordre;
    rendreDirect(etatUi.donnees.chaines);
  });
  $('ordre-direct').addEventListener('change', (evenement) => {
    etatUi.direct.ordre = evenement.target.value;
    rendreDirect(etatUi.donnees.chaines);
  });

  $('recherche').addEventListener('input', (evenement) => {
    etatUi.q = norm(evenement.target.value.trim());
    rendreAnnuaire(etatUi.donnees.chaines);
  });

  $('categorie').addEventListener('change', (evenement) => {
    etatUi.categorie = evenement.target.value;
    rendreAnnuaire(etatUi.donnees.chaines);
  });

  $('tri').addEventListener('change', (evenement) => {
    etatUi.tri = evenement.target.value;
    etatUi.ordre = ordreParDefaut(etatUi.tri);
    $('ordre').value = etatUi.ordre;
    rendreAnnuaire(etatUi.donnees.chaines);
  });

  $('ordre').addEventListener('change', (evenement) => {
    etatUi.ordre = evenement.target.value;
    rendreAnnuaire(etatUi.donnees.chaines);
  });

  document.querySelector('thead').addEventListener('click', (evenement) => {
    const bouton = evenement.target.closest('button[data-tri]');
    if (!bouton) return;
    const clef = bouton.dataset.tri;
    if (etatUi.tri === clef) etatUi.ordre = etatUi.ordre === 'asc' ? 'desc' : 'asc';
    else {
      etatUi.tri = clef;
      etatUi.ordre = ordreParDefaut(clef);
    }
    $('tri').value = etatUi.tri;
    $('ordre').value = etatUi.ordre;
    rendreAnnuaire(etatUi.donnees.chaines);
  });

  document.querySelector('thead').addEventListener('input', mettreAJourFiltres);
  document.querySelector('thead').addEventListener('change', mettreAJourFiltres);
  $('reinitialiser').addEventListener('click', reinitialiserFiltres);

  document.getElementById('direct').addEventListener('error', (evenement) => {
    const image = evenement.target;
    if (image.tagName !== 'IMG') return;
    if (image.classList.contains('avatar-direct')) {
      const secours = document.createElement('span');
      secours.className = 'avatar-direct avatar-direct-secours';
      secours.setAttribute('aria-hidden', 'true');
      secours.textContent = image.dataset.initiales || '?';
      image.replaceWith(secours);
      return;
    }
    const secours = image.dataset.avatar;
    if (secours && image.src !== secours) {
      image.src = secours;
      return;
    }
    image.remove();
  }, true);

  document.getElementById('annuaire').addEventListener('error', (evenement) => {
    const image = evenement.target;
    if (image.tagName !== 'IMG') return;
    const secours = document.createElement('span');
    secours.className = 'avatar-secours';
    secours.setAttribute('aria-hidden', 'true');
    secours.textContent = image.dataset.initiales || '?';
    image.replaceWith(secours);
  }, true);

  window.addEventListener('resize', calerEntete);
  setInterval(() => {
    document.querySelectorAll('[data-debut]').forEach((el) => {
      el.textContent = formaterDuree(el.dataset.debut);
    });
  }, 30000);
}

async function demarrer() {
  try {
    const reponse = await fetch('data/etat.json', { cache: 'no-cache' });
    if (!reponse.ok) throw new Error(String(reponse.status));
    etatUi.donnees = await reponse.json();
    remplirCategories(etatUi.donnees.chaines || []);
    rendre();
    brancher();
  } catch {
    $('fraicheur').textContent = 'Dernière mise à jour : inconnue';
    $('compte-direct').textContent = '';
    $('grille').innerHTML = '<p class="vide">Impossible de charger les données.</p>';
  }
}

demarrer();
