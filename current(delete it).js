/*
 * roomfall — code du monde
 *
 * Deux systèmes, un seul `onTick` :
 *
 *   1. la caméra (§ CAMÉRA)        — vue du haut, fixe dans les salles,
 *                                    en suivi dans les couloirs ;
 *   2. la génération (§ CHUNKS)    — copie de chunks modèles autour des joueurs,
 *                                    en un seul appel `api.copyChunk` par chunk.
 *
 * La génération reprend le moteur de Dungeon-Break
 * (https://github.com/Souls-equal/Dungeon-Break, src/dungeon/) réduit à un seul
 * type de chunk : un modèle est un chunk Bloxd complet de 32×32×32, construit à
 * la main dans le monde et référencé par sa coordonnée de chunk. Le générateur
 * ne lit jamais ses blocs : il le copie.
 */

const CHUNK_SIZE = 32;

// ===========================================================================
// CAMÉRA
// ===========================================================================

// --- Vue du haut ---
const CAM_HEIGHT = 13.5;
const FOV = 70;

// IMPORTANT : une caméra qui regarde *exactement* à la verticale (lookDirection
// [0, -1, 0]) n'a pas de "haut" défini. Le moteur se rabat alors sur le regard
// du joueur pour orienter l'image -> la vue tourne dès qu'on change la caméra
// ou qu'on bouge la souris. api.setCameraDirection ne corrige rien : d'après la
// doc, cette fonction change la direction dans laquelle *le joueur* regarde,
// pas l'orientation de la caméra.
// Solution : incliner très légèrement la caméra vers -z (elle regarde vers +z).
// L'orientation est alors fixe dans le monde : le nord reste toujours en haut.
// Augmente CAM_TILT (ex. 3) pour une vue un peu plus "isométrique" si besoin.
const CAM_TILT = 1.0;
const CAM_Z_OFFSET = -CAM_TILT;

// --- Salle dans chaque chunk (coordonnées locales 0-31) ---
// x,z: [25,9] à [6,22] = la salle, le reste = couloirs.
// Donc : x entre 6 et 25, z entre 9 et 22 (dans le chunk du joueur).
const ROOM_MIN_X = 6;
const ROOM_MAX_X = 25;
const ROOM_MIN_Z = 9;
const ROOM_MAX_Z = 22;

// Centre de la salle (coordonnées locales) : (15.5, 15.5)
const ROOM_CENTER_X = (ROOM_MIN_X + ROOM_MAX_X) / 2;
const ROOM_CENTER_Z = (ROOM_MIN_Z + ROOM_MAX_Z) / 2;

// Fluidité des transitions salle <-> couloir
const ROOM_BLEND_MS = 250;
const FOLLOW_BLEND_MS = 250;
const Y_BLEND_MS = 120;

const camEnabled = {};
// Mode actuel : "room" (fixe sur la salle) ou "corridor" (suit le joueur)
const camMode = {};
// Chunk de la salle affichée en mode "room" : [chunkX, chunkZ]
const roomChunk = {};
// Dernière hauteur Y appliquée en mode "room", pour suivre le joueur en Y
const playerCamY = {};

function getChunkCoords(pos) {
    return [
        Math.floor(pos[0] / CHUNK_SIZE),
        Math.floor(pos[1] / CHUNK_SIZE),
        Math.floor(pos[2] / CHUNK_SIZE)
    ];
}

// Mode salle : caméra fixe centrée sur la salle du chunk donné.
// X/Z ne bougent pas tant que le joueur reste dans la salle,
// seule la hauteur suit le joueur (y + CAM_HEIGHT).
// Légèrement reculée en z pour que l'orientation (le "haut" de l'image)
// soit définie par le monde et non par le regard du joueur.
function applyRoomCamera(playerId, chunkX, chunkZ, playerY, blendMs) {
    const camX = chunkX * CHUNK_SIZE + ROOM_CENTER_X;
    const camZ = chunkZ * CHUNK_SIZE + ROOM_CENTER_Z;

    api.setClientOption(playerId, "gameCamera", {
        mode: "fixed",
        playerFacing: "cursor",
        position: [camX, playerY + CAM_HEIGHT, camZ + CAM_Z_OFFSET],
        lookAt: [camX, playerY, camZ],
        fov: FOV,
        blendInMs: blendMs
    });

    camMode[playerId] = "room";
    roomChunk[playerId] = [chunkX, chunkZ];
    playerCamY[playerId] = playerY;
}

// Mode couloir : suivi natif du joueur (doc Bloxd "follow").
// Le client déplace la caméra tout seul, aucun tick nécessaire.
// offset [0, CAM_HEIGHT, CAM_Z_OFFSET] = juste au-dessus du joueur et un peu
// derrière : la caméra regarde le joueur (donc vers le bas) avec une
// orientation fixe dans le monde, sans jamais passer par la verticale exacte.
function applyFollowCamera(playerId, blendMs) {
    api.setClientOption(playerId, "gameCamera", {
        mode: "follow",
        playerFacing: "cursor",
        offset: [0, CAM_HEIGHT, CAM_Z_OFFSET],
        fov: FOV,
        blendInMs: blendMs
    });

    camMode[playerId] = "corridor";
    delete roomChunk[playerId];
}

function updateChunkCamera(playerId, x, y, z) {
    if (!camEnabled[playerId]) return;

    const chunk = getChunkCoords([x, y, z]);
    const localX = x - chunk[0] * CHUNK_SIZE;
    const localZ = z - chunk[2] * CHUNK_SIZE;

    const inRoom =
        localX >= ROOM_MIN_X && localX <= ROOM_MAX_X &&
        localZ >= ROOM_MIN_Z && localZ <= ROOM_MAX_Z;

    if (inRoom) {
        // Dans la salle : caméra fixe sur le centre de cette salle.
        const prev = roomChunk[playerId];
        const sameRoom =
            camMode[playerId] === "room" &&
            prev && prev[0] === chunk[0] && prev[1] === chunk[2];

        if (!sameRoom) {
            // Entrée dans une salle (nouvelle ou différente) : on s'y repositionne.
            applyRoomCamera(playerId, chunk[0], chunk[2], y, ROOM_BLEND_MS);
        } else if (playerCamY[playerId] !== y) {
            // Même salle, le joueur monte/descend : on suit juste en hauteur.
            applyRoomCamera(playerId, chunk[0], chunk[2], y, Y_BLEND_MS);
        }
        // Sinon : rien à faire, la caméra reste fixe sur la salle.
    } else {
        // Hors de la salle (couloir) : on bascule en suivi du joueur.
        if (camMode[playerId] !== "corridor") {
            applyFollowCamera(playerId, FOLLOW_BLEND_MS);
        }
        // Déjà en suivi : le client suit tout seul, rien à faire.
    }
}

function updateAllCameras() {
    for (const playerId in camEnabled) {
        if (!camEnabled[playerId]) continue;
        const pos = playerPosition(playerId);
        if (!pos) continue;
        updateChunkCamera(playerId, pos[0], pos[1], pos[2]);
    }
}

// ===========================================================================
// CHUNKS — génération autour des joueurs, par copie de chunks modèles
// ===========================================================================
//
// Une salle = un chunk Bloxd de 32×32×32, obtenu en UN appel :
//
//     api.copyChunk([srcX, srcY, srcZ], [destX, destY, destZ]);
//
// Trois faits du moteur gouvernent tout ce qui suit (constatés en jeu) :
//
//   1. `copyChunk` fait tout le travail : une copie tient dans un tick, et un
//      chunk entier coûte un seul appel, pas 32 768.
//   2. « Does nothing if the source chunk is not loaded. » Une copie depuis un
//      chunk non chargé n'est pas une erreur : c'est un silence. On lit donc
//      la source avant de copier.
//   3. Un `getBlock` dans un chunk que le serveur n'a pas envoyé *est* la
//      demande d'envoi, et le chunk répond deux ticks plus tard. C'est ce qui
//      remplace toute attente, toute minuterie et toute boucle de reprise.
//
// Rien n'est jamais écrit dans un chunk : le générateur ne fait que copier et
// lire. Une salle est là, ou elle n'est pas là — aucun état intermédiaire.

// --- Les modèles ---
// Coordonnées de CHUNK, pas de blocs : [-17, 0, 2] est le chunk qui commence au
// bloc x = -544, z = 64. Un pas de 1 sur x vaut 32 blocs.
//
// Les salles d'origine sont construites dans un rectangle de chunks :
// x de -17 à -11 (7 valeurs) × z de -4 à 2 (7 valeurs), à l'étage 0 — soit
// 49 salles entre les chunks [-17, 0, -4] et [-11, 0, 2].
const TEMPLATE_X = [-17, -11];
const TEMPLATE_Y = 0;
const TEMPLATE_Z = [-4, 2];

/** Tous les chunks du rectangle, dans un ordre stable. */
function roomTemplateChunks() {
    const chunks = [];
    for (let x = TEMPLATE_X[0]; x <= TEMPLATE_X[1]; x += 1) {
        for (let z = TEMPLATE_Z[0]; z <= TEMPLATE_Z[1]; z += 1) {
            chunks.push([x, TEMPLATE_Y, z]);
        }
    }
    return chunks;
}

// Une salle est tirée au hasard parmi elles, par un hash stable de la position
// du chunk : la distribution est aléatoire, mais un chunk reçoit toujours la
// même salle. Un joueur qui revient, ou un monde rechargé, retrouve exactement
// les mêmes — et re-tirer ne dépend d'aucune mémoire.
const TEMPLATE_CHUNKS = roomTemplateChunks();

// Étage où les salles sont copiées, en chunks. `[x, y, z]` des modèles n'a pas
// besoin d'être à la même hauteur : seule la colonne du bloc de sol est lue.
// 2 = blocs 64 à 95, au-dessus du terrain naturel du monde.
const DEST_CHUNK_Y = 2;

// --- Réglages de la file ---
// Chunks générés autour de chaque joueur : 1 = 3×3, soit les 8 chunks autour du
// sien (96 blocs de large). Le joueur est au milieu d'un anneau complet, donc le
// bord de la zone construite n'est jamais dans le champ de la caméra.
// 2 donnerait 5×5 = 25 chunks, ce qui n'est pas utile ici.
const VIEW_CHUNKS = 1;

// Ticks entre deux scans de l'entourage. Un joueur se déplace d'un bloc par
// tick au plus : scanner à chaque tick ne trouverait rien de plus.
const SCAN_TICKS = 4;

// Ticks entre la lecture d'un chunk lointain et le moment où il accepte une
// copie. Mesuré : deux ticks. Compté depuis la lecture que fait la sonde.
const CHUNK_LOAD_TICKS = 2;

// Copies par tick. Une copie est un appel mais écrit 32 768 blocs côté serveur :
// jamais deux.
const COPIES_PER_TICK = 1;

// Chunks examinés par scan, et taille maximale de la file. Bornés pour qu'un
// scan ne devienne jamais un tick interminable quand un joueur arrive dans une
// zone vide.
const MAX_PLANNED_PER_SCAN = 12;
const MAX_QUEUED = 96;

// Nombre maximal de chunks que le monde peut porter. La carte est limitée et le
// serveur ne garde qu'une quarantaine de chunks : au-delà, on ne génère plus.
// Le compte est tenu par chunk (pas par copie), et il inclut les salles trouvées
// déjà construites, donc une salle comptée ne l'est jamais deux fois.
const MAX_TOTAL_CHUNKS = 40;

// Zone de tirage de `/chunks`, reprise de Dungeon-Break : x et z en chunks, de
// -3125 à 3124, soit ±100 000 blocs. Une salle tirée là est loin de tout ce qui
// existe déjà, donc chaque essai repart d'une zone neuve.
const RANDOM_CHUNK_MIN = -3125;
const RANDOM_CHUNK_MAX = 3124;

// Rayon (en chunks) dans lequel une salle construite peut servir de filet : au
// delà, mieux vaut laisser tomber que téléporter un joueur à l'autre bout du monde.
const RESCUE_RADIUS_CHUNKS = 3;

// Lectures d'un modèle avant de le désactiver pour la session. Pas une seule :
// une lecture est aussi la demande d'envoi du chunk, qui prend deux ticks. Pas
// l'infini non plus : un modèle vraiment absent ne doit pas coûter une lecture
// à chaque copie, pour toujours.
const TEMPLATE_READ_ATTEMPTS = 4;

// --- Sécurité anti-chute ---
// Un joueur qui marche dans un chunk pas encore copié tombe dans le vide. Dès
// que son propre chunk est prêt et qu'il passe sous le sol, il est remis dans
// la salle. La marge laisse le temps à une copie normale de se poser.
const FALL_GUARD = true;
const FALL_MARGIN = 10;
const LANDING_ABOVE_FLOOR = 2.5;
const FALL_WARNING_COOLDOWN = 200; // ticks

// Cellule du centre d'une salle, en local : le milieu du chunk, qui est aussi
// le centre de la salle (6..25, 9..22) et la cellule que sonde le générateur.
const PROBE_LOCAL_X = 16;
const PROBE_LOCAL_Z = 16;

/** Une lecture de bloc qui ne jette jamais : `null` = chunk pas envoyé. */
function readBlock(x, y, z) {
    try {
        const name = api.getBlock(x, y, z);
        return typeof name === "string" ? name : null;
    } catch (_) {
        return null;
    }
}

/** La position d'un joueur, ou `null` s'il n'est pas lisible (déconnecté, etc.). */
function playerPosition(playerId) {
    try {
        const pos = api.getPosition(playerId);
        if (!pos || !Array.isArray(pos) || pos.length !== 3) return null;
        if (pos.some((value) => typeof value !== "number" || !Number.isFinite(value))) return null;
        return pos;
    } catch (_) {
        return null;
    }
}

// Joueurs connus. `api.getPlayerIds` est la source ; `onPlayerJoin` /
// `onPlayerLeave` prennent le relais quand elle manque, pour que la génération
// ait toujours quelqu'un autour de qui construire.
const knownPlayers = new Set();

function playerIds() {
    const ids = [];
    try {
        if (typeof api.getPlayerIds === "function") {
            const list = api.getPlayerIds();
            if (Array.isArray(list)) for (const id of list) ids.push(id);
        }
    } catch (_) {
        // API absente ou en erreur : on se rabat sur les joueurs vus.
    }
    if (ids.length > 0) {
        for (const id of ids) knownPlayers.add(id);
        return ids;
    }
    return Array.from(knownPlayers);
}

function chunkKey(chunkX, chunkZ) {
    return `${chunkX}|${chunkZ}`;
}

/** Hash stable et bien mélangé : mêmes entrées, même nombre, toujours. */
function hashOf(chunkX, chunkZ) {
    let hash = 2166136261;
    const source = `${chunkX}|${chunkZ}`;
    for (let index = 0; index < source.length; index += 1) {
        hash ^= source.charCodeAt(index);
        hash = Math.imul(hash, 16777619) >>> 0;
    }
    hash ^= hash >>> 15;
    hash = Math.imul(hash, 2246822507) >>> 0;
    hash ^= hash >>> 13;
    return hash >>> 0;
}

// Les modèles, lus une fois. `src` est le coin du chunk du modèle, en blocs :
// `copyChunk` accepte n'importe quelle cellule du chunk, le coin garde
// l'arithmétique évidente.
let templateTable = null;

function templates() {
    if (templateTable) return templateTable;
    templateTable = [];
    for (let index = 0; index < TEMPLATE_CHUNKS.length; index += 1) {
        const entry = TEMPLATE_CHUNKS[index];
        if (!Array.isArray(entry) || entry.length !== 3) continue;
        const chunk = entry.map((value) => Math.floor(Number(value)));
        if (chunk.some((value) => !Number.isFinite(value))) continue;
        templateTable.push({
            index,
            chunk,
            src: [chunk[0] * CHUNK_SIZE, chunk[1] * CHUNK_SIZE, chunk[2] * CHUNK_SIZE]
        });
    }
    return templateTable;
}

/**
 * Le modèle d'un chunk : un tirage stable, jamais un hasard.
 *
 * Le même chunk reçoit toujours le même modèle, donc un joueur qui revient, ou
 * un monde rechargé, retrouve exactement les mêmes salles. Rien n'a besoin d'être
 * mémorisé pour que ça tienne.
 *
 * Avec un seul modèle, c'est toujours celui-là. En ajouter un déplace le tirage
 * (`hash % count`) : c'est accepté tant que les salles se construisent.
 */
function templateFor(chunkX, chunkZ) {
    const list = templates();
    if (list.length === 0) return null;
    return list[hashOf(chunkX, chunkZ) % list.length];
}

// Le socle de la salle. Le sol qu'on cherche est le premier bloc qui n'est ni de
// l'air, ni ce socle : sans ça, la colonne d'un modèle posé sur une couche de
// Bedrock renverrait le Bedrock, et le joueur atterrirait dans le socle.
const BASE_BLOCK_NAME = "Bedrock";

// Modèle index → { localY, name } du premier bloc solide de sa colonne centrale,
// ou `null` tant que la colonne n'est pas lisible. Le sol est LU dans le modèle,
// jamais configuré : c'est le bloc sur lequel le joueur atterrit.
const templateFloors = new Map();

function templateFloor(template) {
    if (templateFloors.has(template.index)) return templateFloors.get(template.index);
    const x = template.src[0] + PROBE_LOCAL_X;
    const z = template.src[2] + PROBE_LOCAL_Z;
    for (let cell = 0; cell < CHUNK_SIZE; cell += 1) {
        const name = readBlock(x, template.src[1] + cell, z);
        // `null` = chunk pas envoyé, pas « pas de sol » : on ne mémorise rien,
        // une lecture ultérieure répondra.
        if (name === null) return null;
        if (name === "Air" || name === BASE_BLOCK_NAME) continue;
        const floor = { localY: cell, name };
        templateFloors.set(template.index, floor);
        return floor;
    }
    // Colonne entièrement vide : un modèle sans sol. Mémorisé pour ne pas la
    // relire 32 fois par sonde.
    templateFloors.set(template.index, null);
    return null;
}

// --- La marque d'une salle copiée ---
//
// Le premier jet comparait le bloc de sol de la destination au bloc de sol du
// modèle. Sur un monde plat en herbe, les deux valent « Grass Block » : TOUS les
// chunks passaient pour déjà construits, et rien n'était jamais copié.
//
// Une salle ne vient que de nous : la seule question est donc « avons-nous déjà
// copié ici ? ». La réponse est écrite sur place avec `setBlockData`, qui stocke
// des données SUR un bloc existant sans le changer — c'est la seule écriture du
// générateur, et elle ne modifie aucun bloc. Elle survit au redémarrage, au
// relog et à l'éloignement, comme le bloc qui la porte.
//
// Sans `setBlockData` dans l'API, il reste la mémoire de session (`planned`) :
// un aller-retour lointain recopie, ce qui est visuellement identique.
const MARKER_KEY = "roomfall";

/** La cellule de la marque : le bloc de sol du modèle, au centre du chunk copié. */
function markerCell(chunkX, chunkZ, floor) {
    return [
        chunkX * CHUNK_SIZE + PROBE_LOCAL_X,
        DEST_CHUNK_Y * CHUNK_SIZE + floor.localY,
        chunkZ * CHUNK_SIZE + PROBE_LOCAL_Z
    ];
}

/** Une salle a-t-elle déjà été copiée dans ce chunk ? */
function hasMarker(chunkX, chunkZ, floor) {
    if (typeof api.getBlockData !== "function") return false;
    const [x, y, z] = markerCell(chunkX, chunkZ, floor);
    try {
        const data = api.getBlockData(x, y, z);
        return Boolean(data && data[MARKER_KEY]);
    } catch (_) {
        // Chunk pas envoyé : `getBlockData` jette. Pas de marque lisible n'est
        // pas une salle absente, mais la prochaine sonde redemandera le chunk.
        return false;
    }
}

/** Écrit la marque d'une salle copiée. Idempotent. */
function writeMarker(chunkX, chunkZ, floor) {
    if (typeof api.setBlockData !== "function") return;
    const [x, y, z] = markerCell(chunkX, chunkZ, floor);
    try {
        api.setBlockData(x, y, z, { [MARKER_KEY]: 1 });
    } catch (_) {
        // Chunk non envoyé : la marque sera écrite à la confirmation suivante.
    }
}

/**
 * Deux questions, une seule lecture : ce chunk est-il envoyé, et porte-t-il déjà
 * une salle ?
 *
 * - Pas de réponse au centre → le chunk n'est pas envoyé, et cette lecture EST
 *   la demande d'envoi. Le chunk répondra `CHUNK_LOAD_TICKS` plus tard.
 * - Une marque sur son bloc de sol → la salle est déjà là. Rien à copier.
 */
function probeChunk(chunkX, chunkZ) {
    const x = chunkX * CHUNK_SIZE + PROBE_LOCAL_X;
    const z = chunkZ * CHUNK_SIZE + PROBE_LOCAL_Z;
    const baseY = DEST_CHUNK_Y * CHUNK_SIZE;

    let loaded = false;
    for (const localY of [0, CHUNK_SIZE - 1]) {
        if (readBlock(x, baseY + localY, z) !== null) {
            loaded = true;
            break;
        }
    }
    if (!loaded) return { loaded: false, occupied: false, floor: null };

    const template = templateFor(chunkX, chunkZ);
    const floor = template ? templateFloor(template) : null;
    if (!floor) return { loaded: true, occupied: false, floor: null };

    return { loaded: true, occupied: hasMarker(chunkX, chunkZ, floor), floor };
}

// --- État de la génération ---
// Un seul « monde » pour l'instant : toutes les salles vivent au même endroit.
const generation = {
    tick: 0,
    // "x|z" → "queued" | "placing" | "placed". Borné à l'entourage du joueur.
    planned: new Map(),
    // "x|z" → premier tick où une copie dans ce chunk peut atterrir.
    ready: new Map(),
    // "x|z" → tick de la copie, jusqu'à ce qu'une sonde voie la salle.
    placingSince: new Map(),
    // Le travail à faire, dans l'ordre.
    queue: [],
    // Modèle index → nombre de lectures qui ont répondu `null`.
    templateAttempts: new Map(),
    // Modèles illisibles : désactivés pour la session, jamais réessayés.
    disabled: new Set(),
    // Salles que le MONDE montre construites (et non celles qu'on a demandées).
    placed: 0,
    // Salles trouvées déjà là à la sonde (marque d'une session précédente).
    existing: 0,
    failures: 0,
    // Chunks du monde qui portent une salle, une seule fois chacun : c'est le
    // compte comparé à `MAX_TOTAL_CHUNKS`, donc le budget de la carte.
    built: new Set(),
    // Le plafond a-t-il été atteint ? Une fois oui, on ne génère plus.
    capped: false,
    // Un `copyChunk` absent de l'API : on le dit une fois, puis on s'arrête.
    copyUnavailable: false,
    // Demande un scan au prochain tick, sans toucher à `tick`.
    forceScan: false,
    // `/chunks` a arrêté la génération : plus de scan, plus de copie.
    paused: false,
};

const lastFallWarning = new Map();

/**
 * Oublie les chunks qui ne sont plus autour du joueur.
 *
 * `planned` est ce qui empêche un scan toutes les quatre ticks de replanifier le
 * même chunk : il faut le garder — mais seulement pour l'entourage, sinon il
 * grossit de vingt-cinq entrées à chaque chunk traversé, pour toujours.
 */
function forgetFarChunks(playerChunkX, playerChunkZ) {
    // Deux portées, parce que les deux états ne disent pas la même chose :
    //   - un chunk *placé* reste connu plus loin, pour qu'un joueur qui revient
    //     ne redemande pas sa construction (une salle ne se défait pas) ;
    //   - un chunk *en vol* est oublié dès qu'il sort de l'anneau qu'on construit,
    //     pour que le plan suive le joueur au lieu de s'étendre derrière lui.
    const doneReach = VIEW_CHUNKS * 2;
    const pendingReach = VIEW_CHUNKS + 2;

    const keep = (key, reach) => {
        const separator = key.indexOf("|");
        const x = Number(key.slice(0, separator));
        const z = Number(key.slice(separator + 1));
        return Math.abs(x - playerChunkX) <= reach && Math.abs(z - playerChunkZ) <= reach;
    };

    for (const key of generation.planned.keys()) {
        const reach = generation.planned.get(key) === "placed" ? doneReach : pendingReach;
        if (!keep(key, reach)) generation.planned.delete(key);
    }
    for (const key of generation.ready.keys()) {
        if (!keep(key, pendingReach)) generation.ready.delete(key);
    }
    for (const key of generation.placingSince.keys()) {
        if (!keep(key, doneReach)) generation.placingSince.delete(key);
    }
}

/** Chunks planifiés ou copiés qui ne sont pas encore confirmés. */
function inFlight() {
    let count = 0;
    for (const state of generation.planned.values()) {
        if (state === "queued" || state === "placing") count += 1;
    }
    return count;
}

/** Met en file les chunks autour d'un joueur, du plus proche au plus loin. */
function planAround(playerChunkX, playerChunkZ) {
    forgetFarChunks(playerChunkX, playerChunkZ);

    const radius = VIEW_CHUNKS;
    const candidates = [];
    for (let dx = -radius; dx <= radius; dx += 1) {
        for (let dz = -radius; dz <= radius; dz += 1) {
            candidates.push({
                x: playerChunkX + dx,
                z: playerChunkZ + dz,
                distance: Math.abs(dx) + Math.abs(dz)
            });
        }
    }
    candidates.sort((a, b) => a.distance - b.distance || a.x - b.x || a.z - b.z);

    // Le budget de la carte : ce qui est déjà construit, plus ce qui est déjà en
    // vol (planifié ou copié mais pas encore confirmé). Sans ça, un anneau de 9
    // chunks pouvait franchir le plafond de 9.
    let budget = MAX_TOTAL_CHUNKS - generation.built.size - inFlight();

    let planned = 0;
    for (const candidate of candidates) {
        if (budget <= 0) break;
        if (planned >= MAX_PLANNED_PER_SCAN) break;
        if (generation.queue.length >= MAX_QUEUED) break;

        const key = chunkKey(candidate.x, candidate.z);
        if (generation.planned.has(key)) continue;

        const template = templateFor(candidate.x, candidate.z);
        if (!template || generation.disabled.has(template.index)) continue;

        const probe = probeChunk(candidate.x, candidate.z);
        // La sonde est aussi la demande : `ready` retient le premier tick où une
        // copie peut atterrir, que le chunk ait répondu ou doive être envoyé.
        generation.ready.set(key, probe.loaded ? generation.tick : generation.tick + CHUNK_LOAD_TICKS);

        if (!probe.loaded) {
            // Pas envoyé : le monde rattrape en `CHUNK_LOAD_TICKS`, et le prochain
            // scan le reprend. Aucune minuterie, aucune boucle de reprise.
            continue;
        }
        if (probe.occupied) {
            // Une salle est déjà là : on ne la reconstruit pas, et elle compte
            // dans le budget de la carte comme n'importe quelle autre.
            generation.planned.set(key, "placed");
            if (!generation.built.has(key)) {
                generation.built.add(key);
                generation.existing += 1;
            }
            continue;
        }

        generation.planned.set(key, "queued");
        generation.queue.push({ chunkX: candidate.x, chunkZ: candidate.z, template });
        planned += 1;
        budget -= 1;
    }
}

/** Désactive un modèle pour la session et vide sa place dans la file. */
function disableTemplate(template) {
    generation.disabled.add(template.index);
    for (let index = generation.queue.length - 1; index >= 0; index -= 1) {
        if (generation.queue[index].template.index !== template.index) continue;
        generation.planned.delete(chunkKey(generation.queue[index].chunkX, generation.queue[index].chunkZ));
        generation.queue.splice(index, 1);
    }
}

/**
 * Copie un chunk de la file, ou le laisse tomber parce qu'il n'y a rien à faire.
 *
 * Trois cas, et aucun n'est réessayé dans une boucle :
 *
 *   - la **destination n'est pas prête** — le serveur a été prié par une sonde,
 *     il répond `CHUNK_LOAD_TICKS` plus tard. L'entrée retourne en fin de file ;
 *   - le **modèle ne se lit pas** — `copyChunk` ne ferait rien, en silence.
 *     On lit, on compte, et après `TEMPLATE_READ_ATTEMPTS` on désactive le
 *     modèle en le disant ;
 *   - les **deux bouts répondent** — une copie, faite dans le tick.
 */
function placeOne() {
    const item = generation.queue.shift();
    if (!item) return;

    const key = chunkKey(item.chunkX, item.chunkZ);
    const state = generation.planned.get(key);
    if (state === "placing" || state === "placed") return;
    if (generation.disabled.has(item.template.index)) {
        generation.planned.delete(key);
        return;
    }

    // La destination d'abord : une copie dans un chunk non envoyé est perdue
    // sans erreur, et la salle manque simplement.
    const readyAt = generation.ready.get(key);
    if (readyAt === undefined) {
        // Aucune sonde n'a daté ce chunk : on l'oublie plutôt que de le faire
        // tourner en fin de file. Le prochain scan le sonde et le redate.
        generation.planned.delete(key);
        return;
    }
    if (generation.tick < readyAt) {
        // Pas encore le droit d'écrire : le serveur a été prié, il répondra.
        generation.planned.delete(key);
        generation.queue.push(item);
        return;
    }
    generation.ready.delete(key);

    // La source : `copyChunk` lit le modèle à n'importe quelle cellule de son
    // chunk, donc le coin suffit.
    if (readBlock(item.template.src[0], item.template.src[1], item.template.src[2]) === null) {
        generation.planned.delete(key);
        const attempts = (generation.templateAttempts.get(item.template.index) || 0) + 1;
        generation.templateAttempts.set(item.template.index, attempts);
        if (attempts < TEMPLATE_READ_ATTEMPTS) {
            // La lecture elle-même est la demande d'envoi : une seconde chance
            // n'est pas de l'optimisme, c'est la seule façon qu'un modèle en
            // retard de deux ticks serve un jour. En fin de file, pour que le
            // reste continue pendant l'attente.
            generation.queue.push(item);
            return;
        }
        api.log(`modèle ${item.template.index} (${item.template.src.join(", ")}) illisible après ${attempts} lectures : désactivé`);
        disableTemplate(item.template);
        generation.failures += 1;
        return;
    }
    generation.templateAttempts.delete(item.template.index);

    if (typeof api.copyChunk !== "function") {
        if (!generation.copyUnavailable) {
            generation.copyUnavailable = true;
            api.log("api.copyChunk est absent : la génération de chunks est désactivée");
        }
        generation.planned.delete(key);
        return;
    }

    const from = item.template.src;
    const to = [
        item.chunkX * CHUNK_SIZE,
        DEST_CHUNK_Y * CHUNK_SIZE,
        item.chunkZ * CHUNK_SIZE
    ];

    api.copyChunk(from, to);
    generation.planned.set(key, "placing");
    generation.placingSince.set(key, generation.tick);
}

/**
 * La copie est-elle arrivée ?
 *
 * Une seule lecture, au bloc de sol de la destination : il doit porter le même
 * nom que le bloc de sol du modèle. Avant la copie, ce chunk est vide ou nu ;
 * après, il porte la salle. `null` (chunk pas envoyé) n'est pas une réponse.
 */
function roomLanded(chunkX, chunkZ) {
    const template = templateFor(chunkX, chunkZ);
    const floor = template ? templateFloor(template) : null;
    if (!floor) return false;
    const [x, y, z] = markerCell(chunkX, chunkZ, floor);
    const name = readBlock(x, y, z);
    return name !== null && name === floor.name;
}

/**
 * Lit les copies qui n'ont pas encore été vues.
 *
 * Une copie est faite dans le tick, mais ce que le monde montre n'est que ce que
 * le serveur a appliqué : la vérification se fait donc au tick SUIVANT, jamais
 * dans celui de la copie. C'est toute la différence entre compter une demande et
 * compter une salle.
 *
 * Une salle toujours invisible après `CHUNK_LOAD_TICKS` manque vraiment :
 * l'entrée est oubliée, et le prochain scan la remet en file, à une copie près.
 * Ce n'est pas une boucle de reprise — le scan EST la reprise.
 */
function verifyCopied() {
    for (const [key, state] of generation.planned) {
        if (state !== "placing") continue;
        const since = generation.placingSince.get(key);
        if (since === undefined || generation.tick <= since) continue;

        const separator = key.indexOf("|");
        const chunkX = Number(key.slice(0, separator));
        const chunkZ = Number(key.slice(separator + 1));

        if (roomLanded(chunkX, chunkZ)) {
            generation.planned.set(key, "placed");
            generation.placed += 1;
            generation.built.add(key);
            generation.placingSince.delete(key);
            // La marque n'est écrite qu'une fois la salle vue : elle porte sur un
            // bloc qui existe vraiment, donc elle ne sera pas effacée par la copie.
            const template = templateFor(chunkX, chunkZ);
            const floor = template ? templateFloor(template) : null;
            if (floor) writeMarker(chunkX, chunkZ, floor);
            continue;
        }
        if (generation.tick - since < CHUNK_LOAD_TICKS) continue;
        generation.planned.delete(key);
        generation.placingSince.delete(key);
        generation.failures += 1;
    }
}

/** La salle construite la plus proche d'un chunk, ou `null`. */
function nearestBuiltChunk(chunkX, chunkZ) {
    let best = null;
    let bestDistance = Infinity;
    for (const key of generation.built) {
        const separator = key.indexOf("|");
        const x = Number(key.slice(0, separator));
        const z = Number(key.slice(separator + 1));
        const distance = (x - chunkX) * (x - chunkX) + (z - chunkZ) * (z - chunkZ);
        if (distance < bestDistance) {
            bestDistance = distance;
            best = { x, z };
        }
    }
    return best;
}

/** Le centre d'une salle, juste au-dessus de son sol. */
function roomLanding(chunkX, chunkZ) {
    const template = templateFor(chunkX, chunkZ);
    const floor = template ? templateFloor(template) : null;
    const floorY = DEST_CHUNK_Y * CHUNK_SIZE + (floor ? floor.localY : 0);
    return [chunkX * CHUNK_SIZE + PROBE_LOCAL_X, floorY + LANDING_ABOVE_FLOOR, chunkZ * CHUNK_SIZE + PROBE_LOCAL_Z];
}

/**
 * Rattrape un joueur qui tombe hors d'une salle.
 *
 * Deux fenêtres, et **seulement** ces deux-là : le joueur doit être juste sous le
 * niveau de la salle, jamais simplement « bas ». Sans cette borne, un joueur qui
 * vit dans le monde normal (bien en dessous de la bande de génération) serait
 * aspiré dans une salle à chaque tick.
 *
 *   - sa salle est construite : il est passé sous son sol → remis au centre ;
 *   - sa salle ne l'est pas encore (ou plus, plafond atteint) : il tombe dans la
 *     bande de génération → remis dans la salle construite la plus proche.
 */
function guardFalls() {
    const baseY = DEST_CHUNK_Y * CHUNK_SIZE;

    for (const playerId of playerIds()) {
        const pos = playerPosition(playerId);
        if (!pos) continue;

        const chunkX = Math.floor(pos[0] / CHUNK_SIZE);
        const chunkZ = Math.floor(pos[2] / CHUNK_SIZE);
        const key = chunkKey(chunkX, chunkZ);

        if (generation.planned.get(key) === "placed") {
            const template = templateFor(chunkX, chunkZ);
            const floor = template ? templateFloor(template) : null;
            if (!floor) continue;
            const floorY = baseY + floor.localY;
            // Fenêtre : sous le sol de la salle, mais encore dans sa profondeur.
            if (pos[1] >= floorY - FALL_MARGIN || pos[1] <= floorY - CHUNK_SIZE) continue;
            try {
                api.setPosition(playerId, roomLanding(chunkX, chunkZ));
                warnFall(playerId, "Tu es tombé sous la salle : remis au centre.");
            } catch (_) {}
            continue;
        }

        // Chunk sans salle : on n'intervient que si le joueur tombe DANS la bande
        // de génération, pas dans le monde normal d'en dessous.
        if (pos[1] >= baseY - FALL_MARGIN || pos[1] <= baseY - CHUNK_SIZE) continue;
        const target = nearestBuiltChunk(chunkX, chunkZ);
        if (!target) continue;
        // Seulement une salle proche : un essai `/chunks` laisse ses salles à
        // 100 000 blocs, et personne ne veut y être renvoyé.
        if ((target.x - chunkX) ** 2 + (target.z - chunkZ) ** 2 > RESCUE_RADIUS_CHUNKS ** 2) continue;
        try {
            api.setPosition(playerId, roomLanding(target.x, target.z));
            warnFall(playerId, "Cette zone n'est pas générée : retour dans la dernière salle.");
        } catch (_) {}
    }
}

/** Message d'anti-chute, au plus une fois toutes les `FALL_WARNING_COOLDOWN` ticks. */
function warnFall(playerId, text) {
    const last = lastFallWarning.get(playerId) || -FALL_WARNING_COOLDOWN;
    if (generation.tick - last < FALL_WARNING_COOLDOWN) return;
    lastFallWarning.set(playerId, generation.tick);
    try {
        api.sendMessage(playerId, text, { color: "orange" });
    } catch (_) {}
}

/** Le tick de la génération : scanner, copier, vérifier. */
function chunkTick() {
    generation.tick += 1;

    // `/chunks` (deuxième appui) arrête tout : ni scan, ni copie, ni filet.
    if (generation.paused) return;

    // Rien à faire si l'API ne sait pas copier, ou si tous les modèles sont
    // tombés : on s'arrête au lieu de tourner à vide.
    if (generation.copyUnavailable) return;
    if (generation.disabled.size >= templates().length) return;

    // Le plafond de la carte : une fois `MAX_TOTAL_CHUNKS` chunks porteurs d'une
    // salle, on ne planifie plus rien. Ce qui est déjà en vol est laissé se
    // terminer, sinon une copie faite serait comptée nulle part.
    if (generation.built.size >= MAX_TOTAL_CHUNKS) {
        if (!generation.capped) {
            generation.capped = true;
            generation.queue.length = 0;
            if (typeof api.log === "function") {
                api.log(`plafond atteint : ${generation.built.size} chunks, la génération s'arrête`);
            }
        }
        verifyCopied();
        return;
    }

    // Premier scan au tick 1, un après chaque arrivée, puis un tous les `SCAN_TICKS`.
    if (generation.forceScan || generation.tick === 1 || generation.tick % SCAN_TICKS === 0) {
        generation.forceScan = false;
        for (const playerId of playerIds()) {
            const pos = playerPosition(playerId);
            if (!pos) continue;
            planAround(Math.floor(pos[0] / CHUNK_SIZE), Math.floor(pos[2] / CHUNK_SIZE));
        }
    }

    for (let copy = 0; copy < COPIES_PER_TICK; copy += 1) placeOne();
    verifyCopied();
    if (FALL_GUARD) guardFalls();
}

// ===========================================================================
// `/chunks` — une salle au hasard, puis retour
// ===========================================================================
//
// Utilisé comme un bouton de test, en trois temps :
//
//   premier appui  → une salle est tirée au hasard dans la zone de Dungeon-Break,
//                    le joueur est téléporté au centre, la génération repart de
//                    zéro autour de lui (budget complet) ;
//   deuxième appui → la génération s'arrête et le joueur revient exactement là
//                    où il a lancé la commande ;
//   troisième appui → nouveau tirage, nouvel essai.
//
// Le diagnostic complet reste accessible par `/chunks info`.

const chunkRun = {
    active: false,
    returnPos: null,
    origin: null,
};

function randomChunkCoord() {
    return RANDOM_CHUNK_MIN + Math.floor(Math.random() * (RANDOM_CHUNK_MAX - RANDOM_CHUNK_MIN + 1));
}

/** Remet la génération à neuf : nouveau budget, nouvelle file, nouveau plan. */
function resetGeneration() {
    generation.queue.length = 0;
    generation.planned.clear();
    generation.ready.clear();
    generation.placingSince.clear();
    generation.built.clear();
    generation.placed = 0;
    generation.existing = 0;
    generation.failures = 0;
    generation.capped = false;
    generation.paused = false;
    generation.forceScan = true;
}

/** Premier appui : salle au hasard, téléport au centre, génération relancée. */
function startChunkRun(playerId) {
    const pos = playerPosition(playerId);
    if (!pos) return false;

    chunkRun.returnPos = pos.slice();
    const chunkX = randomChunkCoord();
    const chunkZ = randomChunkCoord();
    chunkRun.origin = [chunkX, chunkZ];
    chunkRun.active = true;
    resetGeneration();

    try {
        // Le centre de la salle : son sol vient du modèle, donc l'arrivée est au
        // bon niveau même si le chunk n'est pas encore copié (la copie suit).
        api.setPosition(playerId, roomLanding(chunkX, chunkZ));
    } catch (_) {
        return false;
    }

    api.sendMessage(
        playerId,
        `Salle aléatoire : chunk ${chunkX}, ${chunkZ} — tu es au centre. `
        + `Relance /chunks pour arrêter et revenir.`,
        { color: "lime" }
    );
    return true;
}

/** Deuxième appui : on arrête la génération et on revient au point de départ. */
function stopChunkRun(playerId) {
    chunkRun.active = false;
    generation.paused = true;
    generation.queue.length = 0;
    generation.planned.clear();
    generation.ready.clear();
    generation.placingSince.clear();

    const back = chunkRun.returnPos;
    if (back) {
        try {
            api.setPosition(playerId, back);
        } catch (_) {
            // Joueur parti entre-temps : rien à faire.
        }
    }

    api.sendMessage(
        playerId,
        `Génération arrêtée — ${generation.built.size} salle(s) dans cette zone`
        + `${back ? ", retour à ta position." : "."}`,
        { color: "orange" }
    );
    return true;
}

/**
 * `/chunks` : tout ce qu'il faut pour voir pourquoi rien ne se construit.
 *
 * Une génération silencieuse a deux causes possibles — le tick n'est pas appelé,
 * ou chaque chunk passe pour déjà construit — et ce rapport les sépare.
 */
function reportGeneration(playerId) {
    const say = (text) => api.sendMessage(playerId, text, { color: "aqua" });
    const has = (name) => (typeof api[name] === "function" ? "oui" : "NON");

    const template = templates()[0];
    const floor = template ? templateFloor(template) : null;
    const sourceLoaded = template
        ? readBlock(template.src[0], template.src[1], template.src[2]) !== null
        : false;

    say(`Génération : ${generation.built.size} / ${MAX_TOTAL_CHUNKS} chunks`
        + `${generation.capped ? " (plafond atteint, arrêtée)" : ""} | `
        + `${generation.placed} posée(s) cette session, ${generation.existing} déjà là, `
        + `${generation.queue.length} en file, ${generation.failures} échec(s), `
        + `${generation.disabled.size} modèle(s) désactivé(s).`);

    say(`Ticks écoulés : ${generation.tick} (0 = la fonction tick n'est pas appelée) | `
        + `joueurs : ${playerIds().length} | getPlayerIds : ${has("getPlayerIds")} | `
        + `copyChunk : ${has("copyChunk")} | marque : ${has("setBlockData")} / ${has("getBlockData")}`);

    say(`Modèles : ${templates().length} salle(s) disponible(s) | ${template ? template.chunk.join(", ") : "—"} : source `
        + `${sourceLoaded ? "chargée" : "PAS chargée"}, sol `
        + `${floor ? `${floor.name} (y local ${floor.localY})` : "illisible"}, `
        + `copie vers le chunk y ${DEST_CHUNK_Y}.`);

    const pos = playerPosition(playerId);
    if (!pos) return;
    const chunkX = Math.floor(pos[0] / CHUNK_SIZE);
    const chunkZ = Math.floor(pos[2] / CHUNK_SIZE);
    const probe = probeChunk(chunkX, chunkZ);
    say(`Ton chunk ${chunkX}, ${chunkZ} (vue ${VIEW_CHUNKS}) : envoyé `
        + `${probe.loaded ? "oui" : "non"}, salle ${probe.occupied ? "déjà là" : "absente"}, `
        + `état ${generation.planned.get(chunkKey(chunkX, chunkZ)) || "pas planifié"}.`);
}

// ===========================================================================
// ÉVÉNEMENTS
// ===========================================================================

// Détection du changement de zone / arrêt sur un bloc
onBlockStandStop = (playerId, x, y, z) => {
    updateChunkCamera(playerId, x, y, z);
};

// **Le tick du monde s'appelle `tick`**, pas `onTick` : un `onTick` n'est jamais
// appelé, et c'est ce qui faisait que rien ne se générait, sans aucune erreur.
// Caméra et génération passent toutes les deux ici.
tick = () => {
    try {
        updateAllCameras();
    } catch (error) {
        // Un tick raté ne doit pas arrêter le suivant.
        if (typeof api.log === "function") api.log(`caméra : ${error && error.message ? error.message : error}`);
    }
    try {
        chunkTick();
    } catch (error) {
        if (typeof api.log === "function") api.log(`génération : ${error && error.message ? error.message : error}`);
    }
};

// Enregistré pour que `getPlayerIds` absent ne laisse pas la génération sans
// personne à qui construire des salles.
onPlayerJoin = (playerId) => {
    knownPlayers.add(playerId);
    generation.forceScan = true; // un scan immédiat, sans toucher aux horloges
};

// Commandes : /cam (vue du haut) et /chunks (état de la génération)
playerCommand = (playerId, cmd) => {
    const parts = String(cmd || "").trim().replace(/^[/!]/, "").split(/\s+/);
    const command = (parts[0] || "").toLowerCase();
    const argument = (parts[1] || "").toLowerCase();

    if (command === "chunks") {
        // `/chunks info` : le diagnostic, sans bouger le joueur.
        if (argument === "info" || argument === "etat" || argument === "état") {
            reportGeneration(playerId);
            return true;
        }
        // `/chunks` : une salle au hasard, puis retour.
        if (chunkRun.active) stopChunkRun(playerId);
        else startChunkRun(playerId);
        return true; // commande exécutée : le chat ne la traite pas
    }

    if (command !== "cam") return;

    camEnabled[playerId] = !camEnabled[playerId];

    if (camEnabled[playerId]) {
        // On repart de zéro pour que updateChunkCamera applique le bon mode :
        // salle fixe si le joueur est dans une salle, suivi sinon.
        delete camMode[playerId];
        delete roomChunk[playerId];
        delete playerCamY[playerId];

        const pos = playerPosition(playerId);
        if (pos) updateChunkCamera(playerId, pos[0], pos[1], pos[2]);

        api.sendMessage(playerId, "Top view enabled", { color: "lime" });
    } else {
        // Retour à la caméra normale
        api.setClientOption(playerId, "gameCamera", {
            mode: "default",
            blendInMs: 300
        });

        delete camMode[playerId];
        delete roomChunk[playerId];
        delete playerCamY[playerId];

        api.sendMessage(playerId, "Top view disabled", { color: "orange" });
    }

    return true; // commande exécutée
};

// Nettoyage
onPlayerLeave = (playerId) => {
    knownPlayers.delete(playerId);
    delete camMode[playerId];
    delete roomChunk[playerId];
    delete playerCamY[playerId];
    delete camEnabled[playerId];
    lastFallWarning.delete(playerId);
};
