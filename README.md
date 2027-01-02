# roomfall

Un donjon pour Bloxd.io, fait de **salles copiées chunk par chunk**, reliées en un
chemin qui mène toujours à une sortie. La sortie est un carré de portails violets :
marcher dessus éteint l'écran au noir et dépose le joueur dans un **étage neuf**,
à une autre coordonnée du ciel.

Le fichier à coller dans l'éditeur de code du monde est **`world-code/worldCode.js`**.
Il est généré : on ne l'édite pas à la main. Son voisin
**`world-code/templateBuilder.js`** est un second World Code, autonome, qui
construit les salles modèles (voir §4).

---

## 1. Où est le code

```
src/                    le jeu, un module par sujet
  config.js             tous les nombres, en un seul endroit
  path.js               le chemin de salles (marche sans retour, reproductible)
  templates.js          les 49 salles modèles, et le sol lu dedans
  templatePlan.js       la géométrie d'une salle modèle (ce que l'outil écrit)
  templateBuilder.js    l'outil : le second World Code, autonome
  layout.js             la géométrie d'un chunk : portes, murs de couloir, portail
  walls.js              écriture de pavés, découpés sous la limite de 360 blocs
  loader.js             la file de génération : planifier, copier, vérifier, meubler
  levels.js             un niveau par joueur : arrivée, sortie, chute, changement d'étage
  fade.js               le fondu au noir du changement d'étage
  camera.js             la caméra vue du haut
  util.js               clés de chunk, hash, hasard reproductible, lectures sûres
  worldCode.js          l'entrée du jeu : assemble les modules, déclare les callbacks
  templateBuilder.js    l'entrée de l'outil : le chantier des salles modèles
tools/build-world-code.mjs   esbuild + vérifications → les deux fichiers de world-code/
tests/                  le générateur, joué contre un faux serveur Bloxd
world-code/worldCode.js       le livrable du jeu (généré, commité)
world-code/templateBuilder.js le livrable de l'outil (généré, commité)
```

| Commande | Effet |
| --- | --- |
| `npm install` | une fois, pour esbuild |
| `npm run build` | régénère les deux fichiers de `world-code/` |
| `npm run check` | échoue si un livrable n'est pas à jour, ou ne compile pas |
| `npm test` | joue les tests (aucun serveur Bloxd n'est nécessaire) |
| `npm run watch` | régénère à chaque sauvegarde dans `src/` |

Le workflow `.github/workflows/world-code.yml` fait la même chose sur GitHub : il
teste sur chaque PR, refuse une PR dont le livrable est périmé, et régénère +
commite `world-code/worldCode.js` quand `main` avance.

---

## 2. Un donjon, c'est un chemin

Un niveau tire une **origine au hasard** dans le ciel (chunks ±3125, soit
±100 000 blocs), puis un **chemin de 6 à 10 salles** : une marche aléatoire qui ne
repasse jamais par une case.

```
   [entrée]──[salle]──[salle]
                  │
             [salle]──[sortie]  ← portail violet au sol
```

Chaque salle est un **chunk Bloxd complet de 32×32×32**, copié d'un seul appel :

```js
api.copyChunk([srcX, srcY, srcZ], [destX, destY, destZ]);
```

Le générateur ne construit aucune géométrie : il **copie**. Une salle existe ou
elle n'existe pas, il n'y a pas d'état intermédiaire.

Seules les salles du chemin sont construites. Les chunks qui ne sont pas sur le
chemin restent vides, et les murs les rendent inaccessibles : on ne peut pas
sortir du chemin, donc on ne tombe jamais dans le vide.

La graine du chemin est stable : un niveau donné se rejoue à l'identique.

---

## 3. Les salles modèles

Elles se déclarent **en coordonnées de chunk**, en haut de `src/templates.js` :

```js
export const TEMPLATE_X = [-17, -11];   // 7 valeurs
export const TEMPLATE_Y = 0;
export const TEMPLATE_Z = [-4, 2];      // 7 valeurs → 49 salles
```

Un pas de 1 sur x vaut 32 blocs. Chaque chunk du chemin reçoit **une salle tirée
au hasard parmi les 49**, par un hash stable de sa position : la distribution est
aléatoire, mais un chunk garde toujours la même salle.

La **sortie** est toujours le même chunk modèle (`EXIT_TEMPLATE_CHUNK`, par défaut
une des 49 salles) : les blocs de portail sont écrits par le générateur sur son
sol, donc aucun chunk de plus n'est nécessaire. Le jour où une vraie salle de
sortie existe, il suffit de changer cette coordonnée.

### Ce qu'un modèle doit respecter

| Règle | Pourquoi |
| --- | --- |
| Le chunk source doit être **chargé** | `copyChunk` ne copie rien depuis un chunk non chargé, sans erreur ni message |
| La colonne du centre (`x 16`, `z 16` en local) doit avoir un **sol** | c'est ce bloc qui donne la hauteur d'atterrissage et le niveau des murs |
| La salle doit tenir dans `x 6..25`, `z 9..22`, avec **quatre portes de 4 blocs de large et 3 de haut**, une au centre de chaque face | c'est là que le générateur bouche les couloirs, et c'est la géométrie que connaît la caméra |

Le sol est **lu**, jamais configuré : c'est le premier bloc de la colonne centrale
qui n'est ni de l'air ni du socle (`Bedrock`). Déplacer un modèle, ou changer son
sol, ne demande donc aucun réglage.

Les 50 chunks modèles sont demandés dès le chargement du monde : un `getBlock`
sur un chunk non envoyé **est** la demande d'envoi, et le chunk répond deux ticks
plus tard.

---

## 4. Construire les salles modèles

`world-code/` contient **deux World Codes séparés**, chacun autonome :

| Fichier | Rôle | À coller |
| --- | --- | --- |
| `world-code/worldCode.js` | le jeu | dans le monde qui joue |
| `world-code/templateBuilder.js` | construit les 49 salles modèles | seul, dans le monde à meubler |

L'outil est complètement autonome : il ne copie aucun chunk, ne touche ni aux
joueurs ni à la caméra, et n'a besoin d'aucun autre code. On le colle dans le
monde, il démarre tout seul au chargement, et il écrit les 49 salles du rectangle
(`x -17..-11`, `z -4..2`, étage 0) en **une vingtaine de secondes** — le temps
d'environ 1 100 écritures de 360 blocs, quatre par tick, pour que le serveur
respire.

Ce qu'il pose dans chaque chunk :

- un **socle** de Bedrock au fond, et un **sol** par-dessus, sur tout le chunk —
  les couloirs ont donc un plancher jusqu'au bord ;
- les **quatre murs** de la salle (`ROOM.wallHeight` blocs), troués de leurs
  quatre portes de 4×3 centrées, une par face ;
- il **efface l'anneau de murs** avant de le redessiner : relancer l'outil corrige
  une salle au lieu d'en superposer une deuxième.

Il ne démarre jamais dans un chunk qui n'a pas répondu : la première lecture est
la demande d'envoi, et l'écriture attend la réponse.

| Commande | Effet |
| --- | --- |
| `/templates` | relance le chantier depuis le début |
| `/templates info` | salles bâties, chantier en cours, nombre d'écritures |
| `/templates stop` | arrête le chantier |

**Ne colle pas les deux fichiers dans le même monde** : les deux déclarent `tick`,
et le second écraserait le premier. Le jeu, lui, ne lit que ce que l'outil a
laissé — mêmes coordonnées, même sol, même géométrie de portes (les deux passent
par `src/config.js`).

Pour changer le sol, une seule ligne : `TEMPLATE.floorBlock` dans `src/config.js`.
Le bloc doit exister dans Bloxd, et ne pas être de l'air ni du Bedrock — c'est le
premier bloc non vide de la colonne centrale que le générateur prend pour le sol.

---

## 5. Les murs : fermer ce qui ne mène nulle part

Une salle modèle a quatre portes. Sur le chemin, une porte mène à la salle
voisine ; les autres mènent à un chunk vide — donc au vide. Le générateur les
bouche, et borde les couloirs :

| Cas | Ce qui est écrit |
| --- | --- |
| Porte **fermée** | le **couloir entier** est bouché : de la porte (passage compris) jusqu'au bord du chunk, sur toute la hauteur des murs — un seul pavé plein par face |
| Porte **ouverte** | deux murs latéraux, de la porte jusqu'au bord du chunk, sur 4 blocs de haut |
| Salle de **sortie** | un carré de 6×6 blocs de `"Purple Portal"` au sol, au centre |

Boucher la seule porte ne suffit pas : il resterait un cul-de-sac de neuf blocs où
l'on se glisse et d'où l'on voit le vide du chunk voisin. Un couloir fermé est donc
bouché d'un bout à l'autre, sur toute sa hauteur, passage compris.

Tout est écrit en `"Darkstone Bricks"`, avec `api.setBlockRect(min, max, block)`.
Cet appel est limité à **360 blocs** : `walls.js` découpe chaque pavé en tranches
sous cette limite, et un test vérifie qu'aucun appel ne la dépasse.

Les murs de la salle elle-même, eux, viennent du modèle : le générateur n'écrit
que ce qui dépend du chemin — il ne redessine jamais une salle.

---

## 6. La génération

Pour chaque joueur, les **9 chunks de son anneau 3×3** sont examinés, du plus
proche au plus loin, et seuls ceux qui sont sur le chemin sont retenus. Un chunk
passe par quatre états, et aucun n'est sauté :

```
queued     dans la file, son chunk de destination a été demandé
placing    la copie est faite, on attend de la voir
placed     la salle est là (relue au tick suivant)
decorated  les murs et, pour la sortie, le portail sont posés
```

Deux règles du moteur gouvernent ce fichier :

1. **Une copie ratée est un silence.** `copyChunk` ne fait rien si la source n'est
   pas chargée. On lit donc la source et la destination avant de copier.
2. **On ne vérifie jamais dans le tick de la copie.** La salle est relue au tick
   suivant ; une salle comptée est une salle que le monde montre. Toujours
   invisible après `chunkLoadTicks`, elle est oubliée et le prochain scan la
   remet en file.

Un chunk copié par tick (une copie écrit 32 768 blocs), un scan toutes les
`scanTicks`. Le budget d'un niveau est **fini** : `maxTotalChunks = 40`, copies en
vol comprises. Au-delà, `capped` est vrai et la génération s'arrête.

Un modèle dont le sol reste illisible après `templateReadAttempts` lectures est
désactivé pour la session, en le disant dans le log : il ne coûte plus une sonde
par scan.

---

## 7. Le passage à l'étage

1. Le joueur pose les pieds sur le portail (`floorY + 1`, tolérance d'un saut :
   passer au-dessus en vol ne compte pas).
2. Fondu au noir — `cameraTint` en `[0, 0, 0, alpha]`, 1000 ms pour éteindre,
   250 ms de noir, 1000 ms pour rallumer. Rien n'est écrit, rien ne clignote.
3. **Pendant le noir** : nouvelle origine au hasard, nouveau chemin, et le joueur
   est téléporté au centre de la salle de départ à `floorY + 2.5`.
4. L'écran se rallume dès que cette salle est `decorated` (au plus tard après
   `arrivalTimeoutMs`).

Un joueur qui passe sous le sol de sa salle est remis dedans ; une chute longue
(ou une sortie du chemin) repart d'un niveau neuf, écran noir.

---

## 8. La caméra

`/cam` bascule la vue du haut.

- **Dans la salle** : caméra `fixed`, centrée sur la salle, `+13.5` blocs
  au-dessus du joueur, inclinée d'un bloc vers `-z`. Elle ne tourne jamais.
- **Dans les couloirs** : caméra `follow` native, que le client anime.

L'inclinaison n'est pas un détail : une caméra qui regarde exactement à la
verticale n'a pas de « haut », le moteur prend alors le regard du joueur comme
référence et l'image tourne. `api.setCameraDirection` n'aide pas : il tourne le
*joueur*, pas la caméra.

---

## 9. Commandes

| Commande | Effet |
| --- | --- |
| `/cam` | active / coupe la vue du haut |
| `/chunks` (ou `/level`) | passe à l'étage suivant — le bouton de test du portail, sans avoir à marcher |
| `/chunks info` | état du niveau : graine, origine, sortie, chunks posés / meublés, échecs, budget |

Une commande prise en charge renvoie `true` ; une commande inconnue renvoie
`undefined` et laisse le jeu tranquille.

---

## 10. Réglages

Tout est dans `src/config.js`. Les plus utiles :

| Constante | Valeur | Rôle |
| --- | --- | --- |
| `DUNGEON.bandChunkY` | `2` | étage (en chunks) où les salles sont copiées : blocs 64 à 95 |
| `DUNGEON.viewChunks` | `1` | chunks générés autour du joueur — `1` = **3×3** |
| `DUNGEON.maxTotalChunks` | `40` | budget d'un niveau, puis la génération s'arrête |
| `DUNGEON.scanTicks` | `4` | ticks entre deux scans de l'entourage |
| `DUNGEON.copiesPerTick` | `1` | copies par tick |
| `DUNGEON.chunkLoadTicks` | `2` | délai mesuré entre la lecture d'un chunk et le moment où il accepte une copie |
| `DUNGEON.maxBlocksPerCall` | `360` | limite documentée de `setBlockRect` |
| `DUNGEON.pathMinRooms` / `pathMaxRooms` | `6` / `10` | longueur du chemin |
| `DUNGEON.portalHalfSize` | `3` | demi-largeur du portail → 6×6 blocs |
| `DUNGEON.fallMargin` | `10` | fenêtre sous le sol avant de remettre le joueur dedans |
| `FADE.outMs` / `holdMs` / `inMs` | `1000` / `250` / `1000` | le fondu du changement d'étage |
| `TEMPLATE.floorBlock` | `"Darkstone Bricks"` | le sol des modèles bâtis par l'outil |
| `TEMPLATE.callsPerTick` | `4` | écritures de l'outil par tick (360 blocs chacune) |

`ROOM` décrit la salle dans son chunk (bornes, portes, hauteur des murs, matériau) :
c'est la seule description de la géométrie, partagée par les murs et la caméra.

---

## 11. Tests

`npm test` lance le générateur contre un **faux serveur Bloxd** (`tests/fake-world.mjs`)
qui reproduit ce qui compte : une copie depuis un chunk non chargé ne fait rien,
une lecture dans un chunk non envoyé est la demande d'envoi (deux ticks de délai),
et `setBlockRect` refuse plus de 360 blocs.

| Fichier | Ce qu'il vérifie |
| --- | --- |
| `path.test.mjs` | chemin reproductible, sans retour, portes réciproques, une seule porte à l'entrée |
| `layout.test.mjs` | couloir fermé bouché de bout en bout (bloc par bloc), couloirs ouverts murés, portail de 6×6, aucun pavé hors du chunk ni au-dessus de 360 blocs |
| `loader.test.mjs` | seuls les chunks du chemin, l'ordre copie → vérification → murs, le budget, un modèle illisible désactivé |
| `levels.test.mjs` | arrivée posée au sol, portail → fondu → niveau neuf, double déclenchement refusé, chute rattrapée |
| `bundle.test.mjs` | le fichier livré se charge dans une VM, `tick` existe, un joueur reçoit une salle, `/chunks` change d'étage |
| `templateBuilder.test.mjs` | l'outil bâtit les 49 salles (portes ouvertes, murs pleins, socle et sol sur tout le chunk), se relance, et **le jeu sait lire ce qu'il vient de bâtir** |

---

## 12. Ce que le projet a déjà payé

Ces erreurs ont coûté du temps ; elles sont ici pour ne pas les refaire.

| Piège | Réalité |
| --- | --- |
| `onTick` | n'est **jamais** appelé, sans erreur. Le callback du monde s'appelle `tick`. |
| `copyChunk` depuis un chunk non chargé | ne fait rien, sans rien dire. On lit avant de copier. |
| `getBlock` dans un chunk non envoyé | lève une erreur — sauf qu'il **est** la demande d'envoi. C'est l'outil, pas l'obstacle. |
| Vérifier une copie dans son propre tick | la salle n'est pas encore là : on vérifie au tick suivant. |
| Caméra parfaitement verticale | pas de « haut » : l'image tourne. Un bloc d'inclinaison suffit. |
| `api.setCameraDirection` | tourne le joueur, pas la caméra. |
| Plus de 360 blocs d'un coup | `setBlockRect` refuse : on découpe. |
| Compter les chunks occupés par leur nom | faux dès qu'une copie est en vol : on tient l'état en session, et on relit le monde. |
