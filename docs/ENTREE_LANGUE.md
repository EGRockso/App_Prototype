# Langue de l’entrée rockso.app

Pour un GET ou HEAD sur `https://rockso.app/`, le Worker lit la préférence HTTP `Accept-Language`. Il choisit le français lorsque la langue de priorité maximale est `fr` ou une variante comme `fr-CA`. À poids égal, la première langue l’emporte. L’anglais est le choix par défaut, y compris si la préférence est absente. La redirection HTTP 302 indique `Vary: Accept-Language` et `Cache-Control: private, no-store`.

Les deux pages existantes sont des destinations directes et ont chacune leur URL canonique. Le sélecteur manuel utilise ces mêmes liens. Un visiteur qui revient plus tard à la racine retrouve la sélection du navigateur. Le choix de langue ne lit ni ne crée de cookie, d’identifiant ou de stockage local. Le serveur conserve la chaîne de requête, et le navigateur reporte l’ancre sur la destination. La redirection intervient avant le chargement de tout HTML ou script de mesure.

## Vérifications avant déploiement

| Scénario | Résultat local |
| --- | --- |
| 17 préférences HTTP, avec un pays simulé contradictoire | Français régional, priorités pondérées, égalités, anglais, autres langues et préférence absente ou inexploitable donnent la destination attendue. |
| Racine avec les cinq UTM, un paramètre répété et une valeur encodée | Une réponse 302 sans corps ni cookie. La chaîne de requête est identique dans la destination. HEAD fonctionne également. |
| 8 requêtes hors négociation | Les URL linguistiques, le formulaire, la politique de confidentialité, le callback OAuth, les autres hôtes et le POST sont transmis à l’origine. Le corps et l’en-tête du POST de contrôle sont conservés. |
| Chromium, parcours de campagne avec JavaScript | En allemand, arrivée en anglais. En français canadien, arrivée en français. Dans les deux cas, une redirection et un seul document HTML 200. Ancre et référent conservés. Le sélecteur manuel ouvre l’autre page avec les UTM. |
| Consentement | Avant choix et après refus, zéro vue Analytics. Avec l’accord déjà exprimé, une vue d’accueil avec la bonne langue et les cinq UTM. Le choix de consentement reste identique. |
| Chromium, JavaScript désactivé | Accès en anglais avec `en-GB` et en français avec `fr-BE`. Liens canoniques et alternances FR/EN/`x-default` présents dans le HTML. |
| Suite Analytics existante | 55 contrôles réussis, dont ceux du SDK PostHog épinglé en transport intercepté. Aucun événement transmis aux services réels. |

La recette dédiée s’exécute avec Node 24, Miniflare 4 et Playwright/Chromium. Elle utilise le moteur local de Cloudflare et un serveur d’origine local. Les variables `ROCKSO_MINIFLARE_MODULE`, `ROCKSO_PLAYWRIGHT_MODULE` et `ROCKSO_BROWSER_PATH` permettent d’utiliser des installations externes au dépôt. La suite Analytics utilise ses paramètres habituels pour le SDK épinglé et la clé projet publique.

```sh
node scripts/check-language-entry.mjs
node scripts/check-analytics.mjs
npx wrangler@4.169.0 deploy --config _edge/language-entry/wrangler.jsonc --dry-run
```

## Activation et retour arrière

La publication des balises HTML sur GitHub Pages et le raccordement du Worker sur Cloudflare sont deux opérations distinctes. La configuration Wrangler est dans `_edge/language-entry/`. Aucun workflow de déploiement n’est ajouté.

Cloudflare compare aussi la chaîne de requête lorsqu’il sélectionne une route Worker. Le motif `https://rockso.app/*` couvre donc les campagnes avec UTM. Le code transmet les requêtes hors racine à l’origine avant toute lecture de la langue. Avant activation, vérifier les routes déjà associées au domaine, le quota Workers et le mode **Fail open**, qui laisse l’origine servir le site si ce quota est atteint. Vérifier également que les deux URL linguistiques servent directement leur document HTML. [Routage Cloudflare](https://developers.cloudflare.com/workers/configuration/routing/routes/) · [Limites et mode de secours](https://developers.cloudflare.com/workers/platform/limits/)

Après autorisation, activer la route puis vérifier, sur une même URL de campagne, une requête `fr-CA` et une requête `en-GB`, leurs destinations et le statut 200 final. Pour revenir au comportement initial, retirer l’association de cette route au Worker. GitHub Pages sert alors de nouveau sa page française à la racine.
