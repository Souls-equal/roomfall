/*
 * walls-in-templates.js — outil à usage unique
 *
 * Ajoute des murs autour des salles D'ORIGINE (les templates), et rien d'autre.
 * Les salles copiées plus tard héritent des murs, puisque le générateur ne fait
 * que copier les chunks modèles.
 *
 * ---------------------------------------------------------------------------
 * COMMENT S'EN SERVIR
 * ---------------------------------------------------------------------------
 *
 * 1. colle ce fichier **à la place** du code du monde (pas à la suite : les deux
 *    définissent `tick`, et le dernier écraserait l'autre) ;
 * 2. tape `/walls` : les murs se construisent en quelques secondes ;
 * 3. remets ton code habituel.
 *
 * La construction est **idempotente** : la relancer repose exactement les mêmes
 * blocs. Aucun bloc de sol n'est touché.
 *
 * ---------------------------------------------------------------------------
 * CE QU'IL CONSTRUIT
 * ---------------------------------------------------------------------------
 *
 * Pour chaque salle, un anneau de murs sur son périmètre (x 6..25, z 9..22 dans
 * le chunk, les bornes de la caméra), du sol jusqu'à `WALL_HEIGHT` blocs, avec
 * une ouverture au milieu de chaque côté : 4 portes, qui donnent sur les
 * couloirs qui entourent la salle.
 *
 * Le sol est **lu**, pas supposé : on monte la colonne du centre de la salle
 * jusqu'au premier bloc qui n'est ni de l'air ni du Bedrock, exactement comme le
 * fait le générateur. Les murs commencent donc juste au-dessus du vrai sol, quel
 * que soit l'étage où les salles ont été construites.
 */

const CHUNK = 32;

// --- Les salles d'origine : les mêmes coordonnées de chunk que le générateur ---
// Rectangle [-17, 0, -4] à [-11, 0, 2] : x de -17 à -11, z de -4 à 2, étage 0.
const TEMPLATE_X = [-17, -11];
const TEMPLATE_Y = 0;
const TEMPLATE_Z = [-4, 2];

// --- La salle dans un chunk (bornes identiques à celles de la caméra) ---
const ROOM_MIN_X = 6;
const ROOM_MAX_X = 25;
const ROOM_MIN_Z = 9;
const ROOM_MAX_Z = 22;

// --- Le mur ---
// Nom de bloc Bloxd des murs.
const WALL_BLOCK = "Darkstone Bricks";

// Hauteur des murs au-dessus du sol de la salle, en blocs.
const WALL_HEIGHT = 4;

// Une porte au milieu de chacune des quatre faces, comme dans les salles
// d'origine : 4 blocs d'ouverture, parfaitement centrés.
//
// Les deux côtés de la salle font un nombre PAIR de cellules (x 6..25 = 20,
// z 9..22 = 14), donc une ouverture de 4 tombe exactement au milieu :
// x 14..17 et z 14..17. `DOOR_WIDTH = 0` referme complètement la salle ;
// `DOOR_HEIGHT` plus petit que `WALL_HEIGHT` laisse un linteau au-dessus.
const DOOR_WIDTH = 4;
const DOOR_HEIGHT = 3;

/**
 * Les cellules d'une ouverture centrée : `width` cellules au milieu de
 * `min..max`, arrondies au plus juste. Avec les bornes de la salle, 4 donne
 * 14..17 des deux côtés — 8 cellules de mur avant, 8 après.
 */
function centredOpening(min, max, width) {
    const start = min + Math.round((max - min + 1 - width) / 2);
    return [start, start + width - 1];
}

// --- Rythme ---
// Une salle toutes les `TICKS_BETWEEN_ROOMS` ticks : 49 salles ≈ 5 secondes.
// Chaque salle coûte une lecture (qui demande l'envoi de son chunk) et huit
// rectangles, donc jamais un tick long.
const ROOMS_PER_TICK = 1;
const TICKS_BETWEEN_ROOMS = 2;

// Lectures d'une colonne de sol avant d'abandonner la salle (chunk jamais envoyé).
const FLOOR_READ_ATTEMPTS = 4;

const walls = {
    tick: 0,
    lastWork: -TICKS_BETWEEN_ROOMS,
    running: false,
    queue: [],
    attempts: new Map(),
    done: 0,
    skipped: 0,
    lastPlayer: null,
};

/** Une lecture qui ne jette jamais : `null` = chunk pas envoyé. */
function readBlock(x, y, z) {
    try {
        const name = api.getBlock(x, y, z);
        return typeof name === "string" ? name : null;
    } catch (_) {
        return null;
    }
}

function say(text) {
    if (walls.lastPlayer) {
        try {
            api.sendMessage(walls.lastPlayer, text, { color: "aqua" });
            return;
        } catch (_) {}
    }
    try {
        if (typeof api.log === "function") api.log(text);
    } catch (_) {}
}

/** Toutes les salles du rectangle, une seule fois chacune. */
function roomChunks() {
    const chunks = [];
    for (let x = TEMPLATE_X[0]; x <= TEMPLATE_X[1]; x += 1) {
        for (let z = TEMPLATE_Z[0]; z <= TEMPLATE_Z[1]; z += 1) {
            chunks.push([x, TEMPLATE_Y, z]);
        }
    }
    return chunks;
}

/**
 * L'étage local du sol de la salle, ou `null` si la colonne n'est pas lisible.
 *
 * On monte la colonne du centre : le premier bloc qui n'est ni de l'air ni du
 * Bedrock est le sol de la salle. `null` veut dire « chunk pas envoyé » — la
 * lecture elle-même est la demande d'envoi, donc on réessaiera.
 */
function floorLocalY(chunkX, chunkY, chunkZ) {
    const x = chunkX * CHUNK + 16;
    const z = chunkZ * CHUNK + 16;
    const baseY = chunkY * CHUNK;
    for (let cell = 0; cell < CHUNK; cell += 1) {
        const name = readBlock(x, baseY + cell, z);
        if (name === null) return null;
        if (name === "Air" || name === "Bedrock") continue;
        return cell;
    }
    return null;
}

/** Un pavé plein. `setBlockRect` fait le travail en un appel quand il existe. */
function fill(x1, y1, z1, x2, y2, z2, blockName) {
    const lowX = Math.min(x1, x2);
    const highX = Math.max(x1, x2);
    const lowY = Math.min(y1, y2);
    const highY = Math.max(y1, y2);
    const lowZ = Math.min(z1, z2);
    const highZ = Math.max(z1, z2);

    if (typeof api.setBlockRect === "function") {
        api.setBlockRect([lowX, lowY, lowZ], [highX, highY, highZ], blockName);
        return;
    }
    for (let x = lowX; x <= highX; x += 1) {
        for (let y = lowY; y <= highY; y += 1) {
            for (let z = lowZ; z <= highZ; z += 1) {
                api.setBlock(x, y, z, blockName);
            }
        }
    }
}

/** Les murs d'une salle, puis ses quatre portes. */
function buildRoom(chunkX, chunkY, chunkZ, floorLocal) {
    const baseX = chunkX * CHUNK;
    const baseY = chunkY * CHUNK;
    const baseZ = chunkZ * CHUNK;

    // Le mur commence juste au-dessus du sol, et ne le remplace jamais.
    const y1 = baseY + floorLocal + 1;
    const y2 = y1 + WALL_HEIGHT - 1;

    const x1 = baseX + ROOM_MIN_X;
    const x2 = baseX + ROOM_MAX_X;
    const z1 = baseZ + ROOM_MIN_Z;
    const z2 = baseZ + ROOM_MAX_Z;

    // Les quatre côtés, un bloc d'épaisseur.
    fill(x1, y1, z1, x2, y2, z1, WALL_BLOCK); // nord (z = ROOM_MIN_Z)
    fill(x1, y1, z2, x2, y2, z2, WALL_BLOCK); // sud  (z = ROOM_MAX_Z)
    fill(x1, y1, z1, x1, y2, z2, WALL_BLOCK); // ouest (x = ROOM_MIN_X)
    fill(x2, y1, z1, x2, y2, z2, WALL_BLOCK); // est  (x = ROOM_MAX_X)

    if (DOOR_WIDTH <= 0) return;

    // Une porte au milieu de chacune des quatre faces : on perce le mur, on
    // n'ajoute rien. Les deux faces en x partagent les mêmes colonnes, les deux
    // en z les mêmes rangées.
    const doorTop = Math.min(y1 + DOOR_HEIGHT - 1, y2);
    const [openX1, openX2] = centredOpening(ROOM_MIN_X, ROOM_MAX_X, DOOR_WIDTH);
    const [openZ1, openZ2] = centredOpening(ROOM_MIN_Z, ROOM_MAX_Z, DOOR_WIDTH);

    fill(baseX + openX1, y1, z1, baseX + openX2, doorTop, z1, "Air"); // nord
    fill(baseX + openX1, y1, z2, baseX + openX2, doorTop, z2, "Air"); // sud
    fill(x1, y1, baseZ + openZ1, x1, doorTop, baseZ + openZ2, "Air"); // ouest
    fill(x2, y1, baseZ + openZ1, x2, doorTop, baseZ + openZ2, "Air"); // est
}

/** Construit une salle de la file, ou l'abandonne si son sol reste illisible. */
function buildNext() {
    const room = walls.queue[0];
    const key = `${room[0]}|${room[2]}`;
    const floorLocal = floorLocalY(room[0], room[1], room[2]);

    if (floorLocal === null) {
        const attempts = (walls.attempts.get(key) || 0) + 1;
        walls.attempts.set(key, attempts);
        if (attempts < FLOOR_READ_ATTEMPTS) return; // on réessaiera, sans bloquer la file
        walls.queue.shift();
        walls.attempts.delete(key);
        walls.skipped += 1;
        say(`salle ${key} : sol illisible après ${attempts} lectures, ignorée`);
        return;
    }

    walls.queue.shift();
    walls.attempts.delete(key);
    buildRoom(room[0], room[1], room[2], floorLocal);
    walls.done += 1;
}

// Le monde n'a qu'un tick : l'outil ne fait qu'une chose, mais il la fait là.
tick = () => {
    walls.tick += 1;
    if (!walls.running) return;
    if (walls.queue.length === 0) {
        walls.running = false;
        say(`Murs terminés : ${walls.done} salle(s), ${walls.skipped} ignorée(s).`);
        return;
    }
    if (walls.tick - walls.lastWork < TICKS_BETWEEN_ROOMS) return;
    walls.lastWork = walls.tick;
    for (let room = 0; room < ROOMS_PER_TICK && walls.queue.length > 0; room += 1) {
        try {
            buildNext();
        } catch (error) {
            walls.queue.shift();
            walls.skipped += 1;
            say(`erreur dans une salle : ${error && error.message ? error.message : error}`);
        }
    }
};

// `/walls` lance la construction, `/walls stop` l'arrête.
playerCommand = (playerId, cmd) => {
    const parts = String(cmd || "").trim().replace(/^[/!]/, "").split(/\s+/);
    const command = (parts[0] || "").toLowerCase();
    const argument = (parts[1] || "").toLowerCase();
    if (command !== "walls") return;

    walls.lastPlayer = playerId;

    if (argument === "stop") {
        walls.running = false;
        walls.queue.length = 0;
        say(`Murs arrêtés : ${walls.done} salle(s) faite(s).`);
        return true;
    }

    if (walls.running) {
        say(`Déjà en cours : ${walls.done} / ${walls.done + walls.queue.length} salle(s).`);
        return true;
    }

    walls.queue = roomChunks();
    walls.attempts.clear();
    walls.done = 0;
    walls.skipped = 0;
    walls.running = true;
    walls.lastWork = walls.tick - TICKS_BETWEEN_ROOMS;
    say(`Murs : ${walls.queue.length} salle(s) à traiter, `
        + `${WALL_BLOCK}, ${WALL_HEIGHT} de haut, portes de ${DOOR_WIDTH} au centre des quatre faces.`);
    return true;
};
