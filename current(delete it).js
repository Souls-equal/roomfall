const CHUNK_SIZE = 32;

// --- Vue du haut ---
const CAM_HEIGHT = 13.5;
const FOV = 70;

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
function applyRoomCamera(playerId, chunkX, chunkZ, playerY, blendMs) {
    const camX = chunkX * CHUNK_SIZE + ROOM_CENTER_X;
    const camZ = chunkZ * CHUNK_SIZE + ROOM_CENTER_Z;

    api.setCameraDirection(playerId, [0, 0, 1]);

    api.setClientOption(playerId, "gameCamera", {
        mode: "fixed",
        playerFacing: "cursor",
        position: [camX, playerY + CAM_HEIGHT, camZ],
        lookDirection: [0, -1, 0],
        fov: FOV,
        blendInMs: blendMs
    });

    camMode[playerId] = "room";
    roomChunk[playerId] = [chunkX, chunkZ];
    playerCamY[playerId] = playerY;
}

// Mode couloir : suivi natif du joueur (doc Bloxd "follow").
// Le client déplace la caméra tout seul, aucun tick nécessaire.
// offset [0, CAM_HEIGHT, 0] = juste au-dessus du joueur, vue du haut.
function applyFollowCamera(playerId, blendMs) {
    api.setClientOption(playerId, "gameCamera", {
        mode: "follow",
        playerFacing: "cursor",
        offset: [0, CAM_HEIGHT, 0],
        lookDirection: [0, -1, 0],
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
        const [x, y, z] = api.getPosition(playerId);
        updateChunkCamera(playerId, x, y, z);
    }
}

// Détection du changement de zone / arrêt sur un bloc
onBlockStandStop = (playerId, x, y, z) => {
    updateChunkCamera(playerId, x, y, z);
};

// Détection continue salle <-> couloir pendant le déplacement.
// Si ces événements n'existent pas dans ton API, ils sont ignorés.
onTick = () => {
    updateAllCameras();
};

onPlayerMove = (playerId, x, y, z) => {
    updateChunkCamera(playerId, x, y, z);
};

// Commande /cam
playerCommand = (playerId, cmd) => {
    if (cmd.trim().toLowerCase() !== "cam") return;

    camEnabled[playerId] = !camEnabled[playerId];

    if (camEnabled[playerId]) {
        // On repart de zéro pour que updateChunkCamera applique le bon mode :
        // salle fixe si le joueur est dans une salle, suivi sinon.
        delete camMode[playerId];
        delete roomChunk[playerId];
        delete playerCamY[playerId];

        const [x, y, z] = api.getPosition(playerId);
        updateChunkCamera(playerId, x, y, z);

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

    return false;
};

// Nettoyage
onPlayerLeave = (playerId) => {
    delete camMode[playerId];
    delete roomChunk[playerId];
    delete playerCamY[playerId];
    delete camEnabled[playerId];
};
