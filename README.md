# roomfall

Code du monde Bloxd : caméra vue du haut + génération de chunks autour des joueurs.

Tout tient dans un seul fichier, `current(delete it).js`, à coller dans l'éditeur de code du monde.

---

## 1. Génération de chunks

Chaque salle est **un chunk Bloxd complet de 32×32×32**, construit à la main dans le monde
et copié en place en **un seul appel** :

```js
api.copyChunk([srcX, srcY, srcZ], [destX, destY, destZ]);
```

Le générateur ne construit aucune géométrie : il copie. Une salle existe ou elle n'existe pas,
il n'y a aucun état intermédiaire.

### Déclarer un modèle

En haut du fichier, en **coordonnées de chunk** (pas de blocs) :

```js
const TEMPLATE_CHUNKS = [
    [-17, 0, 2],   // le chunk qui commence au bloc x = -544, z = 64
];
```

Un pas de 1 sur x vaut 32 blocs. Pour ajouter un type de chunk, on ajoute une ligne :
le modèle d'un chunk est tiré par un hash stable de sa position, donc un chunk reçoit
toujours le même, et un joueur qui revient retrouve les mêmes salles.

Un modèle doit respecter deux choses :

| Règle | Pourquoi |
| --- | --- |
| Le chunk source doit être **chargé** | `copyChunk` ne fait rien depuis un chunk non chargé, sans erreur |
| La colonne du centre (`x 16`, `z 16` en local) doit avoir un **sol** | c'est ce bloc qui est lu pour savoir où le joueur atterrit, et pour y écrire la marque de la salle |

Le sol est **lu**, jamais configuré : le premier bloc qui n'est ni de l'air ni du Bedrock,
en montant depuis le bas du chunk.

### Réglages

| Constante | Rôle |
| --- | --- |
| `VIEW_CHUNKS` | chunks générés autour de chaque joueur — `2` = 5×5 = 25 chunks |
| `DEST_CHUNK_Y` | étage (en chunks) où les salles sont copiées — `2` = blocs 64 à 95 |
| `SCAN_TICKS` | ticks entre deux scans de l'entourage |
| `CHUNK_LOAD_TICKS` | délai mesuré entre la lecture d'un chunk et le moment où il accepte une copie |
| `COPIES_PER_TICK` | copies par tick — jamais plus de 1 : une copie écrit 32 768 blocs |
| `MAX_PLANNED_PER_SCAN`, `MAX_QUEUED` | bornes pour qu'un scan ne devienne jamais un tick interminable |
| `TEMPLATE_READ_ATTEMPTS` | lectures avant de désactiver un modèle illisible |
| `FALL_GUARD`, `FALL_MARGIN` | remise dans la salle d'un joueur tombé dans un chunk pas encore copié |

### Ce que fait un tick

1. **Scan** (tous les `SCAN_TICKS`) — pour chaque joueur, les chunks de son anneau sont
   examinés du plus proche au plus loin, `MAX_PLANNED_PER_SCAN` au plus. Chaque candidate
   coûte **une seule lecture** : au centre du chunk, deux questions à la fois —
   *ce chunk est-il envoyé ?* et *contient-il déjà une salle ?*
2. **Copie** (`COPIES_PER_TICK`) — un chunk dont la destination n'est pas prête retourne en
   fin de file ; un modèle illisible est compté, puis désactivé en le disant.
3. **Vérification** — la copie est relue au tick **suivant**, jamais dans le sien : une salle
   comptée est une salle que le monde montre. Toujours invisible après `CHUNK_LOAD_TICKS`,
   elle est oubliée et le prochain scan la remet en file.

Le générateur ne fait que **copier et lire des blocs**. La seule écriture est une **marque**
posée avec `setBlockData` sur le bloc de sol d'une salle confirmée : elle stocke des données
sur un bloc existant sans le changer, et elle survit au redémarrage. C'est ce qui répond à
« avons-nous déjà copié ici ? » — comparer le nom du bloc de sol ne marche pas : sur un monde
plat en herbe, le terrain naturel porte le même nom que le modèle, et tous les chunks
passaient pour déjà construits (rien n'était jamais copié).

Sans `setBlockData` dans l'API, il reste la mémoire de session : un aller-retour lointain
recopie la salle, ce qui est visuellement identique.

### Commandes

| Commande | Effet |
| --- | --- |
| `/cam` | active / désactive la vue du haut |
| `/chunks` | diagnostic complet : ticks écoulés, joueurs vus, API disponibles, source et sol du modèle, état du chunk du joueur |

`/chunks` existe pour une raison précise : une génération silencieuse a deux causes possibles,
et il les sépare — **`Ticks écoulés : 0`** veut dire que le callback n'est pas appelé, une
**source pas chargée** ou un **sol illisible** veut dire que le modèle est le problème, et
`envoyé oui / salle déjà là` veut dire que le chunk est vu comme construit.

> Le tick du monde s'appelle **`tick`**, pas `onTick`. Un `onTick` n'est jamais appelé — et
> c'est exactement ce qui faisait que rien ne se générait, sans aucune erreur.
> `playerCommand` renvoie **`true`** quand la commande a été exécutée.

---

## 2. Caméra vue du haut

- **Dans la salle** (local `x 6..25`, `z 9..22` du chunk du joueur) : caméra `fixed` centrée
  sur la salle. Elle ne bouge pas ; seule la hauteur suit le joueur.
- **Dans les couloirs** (le reste du chunk) : caméra `follow` native, `offset: [0, 13.5, -1]`.
  Le client suit le joueur tout seul, aucun tick nécessaire.
- `CAM_TILT` incline la caméra de 1 bloc : une caméra qui regarde **exactement** à la
  verticale n'a pas de « haut » défini, et le moteur prend alors le regard du joueur comme
  référence — l'image tourne. `api.setCameraDirection` n'y change rien : cette fonction
  tourne le *joueur*, pas la caméra.

---

## 3. Origine

Le moteur de génération est la version réduite de
[Dungeon-Break](https://github.com/Souls-equal/Dungeon-Break) (`src/dungeon/`), ramenée à un
seul type de chunk.
