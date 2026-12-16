# Twitch Québec

Qui est en direct parmi les streamers québécois, et l’annuaire des chaînes vérifiées.

Le site est statique, servi par GitHub Pages :

**https://julienmaximeeh142-prog.github.io/twitch-quebec/**

Si cette adresse ne répond pas encore, activer Pages une fois : **Settings → Pages → Deploy from a branch → `main` → `/docs` → Save**. Le dossier `docs/` est déjà celui du site.

Le navigateur ne parle qu’au fichier `docs/data/etat.json`. Il n’y a pas de clé dans la page, ni d’appel du navigateur vers Twitch ou StreamQC.

## Ce que la page montre

- **En direct maintenant** — les chaînes québécoises en ondes, avec le titre, la catégorie, les spectateurs, la durée et la miniature quand ces renseignements existent, et un lien vers `https://twitch.tv/<identifiant>`. Recherche par nom, filtre par catégorie ou jeu, tri par spectateurs en direct, durée, moyenne (30 jours) ou nom, croissant ou décroissant.
- **Annuaire** — recherche par nom ou identifiant, filtre par catégorie, et sous chaque colonne un filtre (texte, en direct ou hors ligne, minimum et maximum). Les en-têtes trient la colonne. « Réinitialiser les filtres » efface ces filtres. Tri par nom, catégorie, spectateurs en direct, moyenne (30 jours), sommet (30 jours), sommet de carrière et abonnés, en ordre croissant ou décroissant.
- **Dernière mise à jour** — l’heure du fichier, affichée à l’heure de Toronto (`America/Toronto`).

## D’où viennent les chiffres

| Renseignement | Source |
| --- | --- |
| Liste des chaînes, catégorie habituelle, moyenne et sommets | [StreamQC](https://streamqc.ca/streamers). Une requête directe, puis au plus deux ouvertures de la page dans Chrome si Cloudflare refuse (le cas depuis les machines GitHub). L’annuaire n’est remplacé que si cette lecture réussit. Sinon, la liste déjà publiée reste en place. |
| Titre, spectateurs, heure de début, miniature officielle | API Twitch Helix, seulement si les secrets du dépôt sont définis. |
| Abonnés | Relevé TwitchTracker du 16 décembre 2026, pour les 150 chaînes de `data/graine.json`. Les autres ne sont pas estimées. Un jeton d’application Twitch ne donne pas le nombre d’abonnés. |

Sans secrets Twitch, le site fonctionne quand même : StreamQC dit qui est en direct et dans quelle catégorie, et la miniature est celle que Twitch publie pour une chaîne en ondes. Le titre, le nombre de spectateurs et la durée restent vides tant que Helix n’est pas branché.

Seules des chaînes de l’annuaire québécois sont affichées. Helix ne sert pas à découvrir d’autres chaînes : il dit lesquelles de cette liste sont en direct.

## Mise à jour automatique

Le workflow `.github/workflows/actualiser.yml` tourne **environ toutes les 10 minutes** (minutes 7, 17, 27, 37, 47 et 57, heure UTC), quand on le lance à la main (**Actions → Actualiser les données → Run workflow**), et aussi quand `scripts/actualiser.mjs` ou le fichier du workflow change. Le commit de données ne relance pas le workflow. Il écrit `docs/data/etat.json` et pousse le fichier sur `main`. GitHub Pages republie le site ensuite; le délai habituel est d’une minute ou deux, et le réseau de Pages peut garder l’ancienne copie quelques minutes. L’heure affichée sur la page est celle du fichier, pas celle de votre visite.

GitHub peut retarder un horaire quand la plateforme est chargée, surtout au début de l’heure. Le décalage des minutes limite ce risque. Le plus court intervalle permis est 5 minutes.

### Les 60 jours d’inactivité

GitHub **désactive les workflows planifiés** d’un dépôt public après 60 jours sans activité. Une exécution planifiée ne compte pas comme activité. Un **commit sur `main`** compte.

Chaque exécution réussie change l’horodatage de `docs/data/etat.json` et pousse ce commit avec le jeton du workflow. Ce commit remet le compteur à zéro. Tant que le relevé réussit, l’horaire ne s’éteint pas tout seul.

Si un jour le workflow est déjà marqué « désactivé pour inactivité », un commit ne suffit pas toujours à le rallumer. Onglet **Actions** → **Actualiser les données** → **Enable workflow**, ou :

```bash
gh workflow enable actualiser.yml
```

Si StreamQC ne répond pas et que les deux secrets Twitch sont en place, le direct est quand même mis à jour via Helix à partir de la liste déjà publiée. Si un secret manque et que StreamQC ne répond pas, le fichier existant est laissé tel quel et le workflow reste vert : il n’y a rien de neuf à publier. Le workflow échoue si Helix refuse le jeton, ou si aucune liste n’existe encore et qu’aucune source ne répond. Dans ce dernier cas, l’ancien JSON reste en ligne et le compteur d’inactivité ne bouge pas.

L’horaire est dans le workflow sur `main`, et le workflow est actif. GitHub peut sauter ou retarder les premières exécutions planifiées d’un dépôt neuf; un lancement manuel fait exactement le même travail.

## Brancher l’API Twitch

Recommandé pour le titre, les spectateurs, la durée et la miniature officielle. Le secret ne sort pas du workflow : il n’est pas dans le dépôt ni dans le JSON.

1. Ouvrir [dev.twitch.tv/console/apps](https://dev.twitch.tv/console/apps) et se connecter.
2. Enregistrer une application.
   - Nom : `Twitch Québec` (ou un autre).
   - URL de redirection OAuth : `http://localhost` (le formulaire l’exige; elle n’est pas utilisée, le workflow demande un jeton d’application).
   - Catégorie : intégration d’application.
   - Type de client : confidentiel.
3. Créer l’application, puis générer un nouveau secret client. Copier le **Client ID** et le **Client Secret**. Le secret ne s’affiche qu’une fois.
4. Dans le dépôt GitHub : **Settings → Secrets and variables → Actions → New repository secret**.
   - `TWITCH_CLIENT_ID`
   - `TWITCH_CLIENT_SECRET`
5. Relancer le workflow : **Actions → Actualiser les données → Run workflow**.

Ne commitez jamais ces valeurs, et ne les collez pas dans un fichier du dépôt. Si un secret a fuité, régénérez-le dans la console Twitch et mettez à jour le secret GitHub.

## Lancer un relevé à la main

Onglet **Actions** du dépôt, workflow **Actualiser les données**, bouton **Run workflow**.

En local, depuis la racine du dépôt (Node.js 22) :

```bash
node scripts/actualiser.mjs
```

Avec les secrets dans l’environnement, Helix est utilisé. Sans eux, seul StreamQC l’est. Une seule requête est envoyée à StreamQC.

```bash
TWITCH_CLIENT_ID=... TWITCH_CLIENT_SECRET=... node scripts/actualiser.mjs
```

Le script refuse d’écraser le JSON si StreamQC ne répond pas et que Twitch n’est pas configuré. Si Twitch est configuré mais StreamQC bloque, l’annuaire déjà enregistré est conservé et seul le direct est rafraîchi.

## Fichiers

- `docs/` — le site publié par GitHub Pages (branche `main`, dossier `/docs`).
- `docs/data/etat.json` — les données lues par la page.
- `scripts/actualiser.mjs` — le relevé.
- `data/graine.json` — les 150 chaînes relevées le 16 décembre 2026 (moyennes StreamQC et abonnés TwitchTracker), utilisées pour les abonnés et, en dernier recours, comme liste réduite.
