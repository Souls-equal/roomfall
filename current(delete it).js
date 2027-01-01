const CHUNK_SIZE = 32;

// --- Vue du haut : hauteur au-dessus du joueur ---
const CAM_HEIGHT = 13.5;
const FOV = 70;

// Écran paysage : la largeur visible est plus grande que la hauteur.
// 16/9 = format paysage classique. Mets 4/3 ou 21/9 si besoin.
const ASPECT = 16 / 9;

// Demi-étendue visible au sol, calculée depuis le FOV et la hauteur :
// - HALF_VIEW_Z : distance du centre de l'écran jusqu'au bord haut/bas (monter/descendre)
// - HALF_VIEW_X : distance du centre jusqu'au bord gauche/droite
// Avec FOV 70 et hauteur 13.5 : HALF_VIEW_Z ≈ 9.5 blocs, HALF_VIEW_X ≈ 16.8 blocs.
const HALF_VIEW_Z = Math.tan(((FOV * Math.PI) / 180) / 2) * CAM_HEIGHT;
const HALF_VIEW_X = HALF_VIEW_Z * ASPECT;

// --- Zone morte : quand la caméra commence à suivre ---
// Tant que le joueur reste à moins de LIMIT_X / LIMIT_Z blocs du centre,
// la caméra ne bouge pas (vue centrée, stable).
// Dès qu'il dépasse cette limite, la caméra le suit en le gardant à cette distance.
//
// Vertical (Z) : 0.60 → le suivi démarre PLUS TÔT en montant/descendant,
// car en paysage on voit moins de blocs en hauteur qu'en largeur.
// Horizontal (X) : 0.75 → on attend plus avant de suivre sur les côtés.
// Augmente ces valeurs pour suivre plus tard, diminue-les pour suivre plus tôt.
const DEADZONE_X = 0.75;
const DEADZONE_Z = 0.60;

const LIMIT_X = HALF_VIEW_X * DEADZONE_X; // ≈ 12.6 blocs
const LIMIT_Z = HALF_VIEW_Z * DEADZONE_Z; // ≈ 5.7 blocs

// Fluidité : fondu de la caméra quand elle suit / quand elle se repositionne.
const FOLLOW_BLEND_MS = 120;
const SNAP_BLEND_MS = 250;

const playerChunks = {};
const camEnabled = {};
// Position X/Z actuelle de la caméra (le centre de la vue), par joueur.
const playerCamPos = {};
// Dernière hauteur Y appliquée, pour suivre le joueur en Y sans spammer l'API.
const playerCamY = {};

function getChunkCoords(pos) {
    return [
        Math.floor(pos[0] / CHUNK_SIZE),
        Math.floor(pos[1] / CHUNK_SIZE),
        Math.floor(pos[2] / CHUNK_SIZE)
    ];
}

function applyCamera(playerId, camX, playerY, camZ, blendMs) {
    api.setCameraDirection(playerId, [0, 0, 1]);

    api.setClientOption(playerId, "gameCamera", {
        mode: "fixed",
        playerFacing: "cursor",
        position: [camX, playerY + CAM_HEIGHT, camZ],
        lookDirection: [0, -1, 0],
        fov: FOV,
        blendInMs: blendMs
    });

    playerCamPos[playerId] = [camX, camZ];
    playerCamY[playerId] = playerY;
}

function updateChunkCamera(playerId, x, y, z) {
    if (!camEnabled[playerId]) return;

    const chunk = getChunkCoords([x, y, z]);
    const previous = playerChunks[playerId];

    const chunkChanged =
        !previous ||
        previous[0] !== chunk[0] ||
        previous[1] !== chunk[1] ||
        previous[2] !== chunk[2];

    // 1) Entrée dans un nouveau chunk : on se repositionne sur son centre.
    if (chunkChanged) {
        playerChunks[playerId] = chunk;

        const camX = chunk[0] * CHUNK_SIZE + 16;
        const camZ = chunk[2] * CHUNK_SIZE + 16;

        applyCamera(playerId, camX, y, camZ, SNAP_BLEND_MS);
        return;
    }

    // 2) Même chunk : suivi avec zone morte.
    // Centré sur le joueur au départ, puis la caméra le suit dès qu'il
    // s'approche des bords (plus tôt en Z qu'en X, écran paysage).
    let cam = playerCamPos[playerId];
    if (!cam) {
        // Sécurité : si on n'a pas encore de position caméra, on centre sur le joueur.
        cam = [x, z];
        playerCamPos[playerId] = cam;
    }

    let camX = cam[0];
    let camZ = cam[1];
    let moved = false;

    const dx = x - camX;
    if (dx > LIMIT_X) {
        camX = x - LIMIT_X;
        moved = true;
    } else if (dx < -LIMIT_X) {
        camX = x + LIMIT_X;
        moved = true;
    }

    const dz = z - camZ;
    if (dz > LIMIT_Z) {
        camZ = z - LIMIT_Z;
        moved = true;
    } else if (dz < -LIMIT_Z) {
        camZ = z + LIMIT_Z;
        moved = true;
    }

    // La hauteur suit toujours le joueur (même dans la zone morte),
    // sinon la caméra resterait à l'ancienne altitude en montant/descendant.
    const yChanged = playerCamY[playerId] !== y;

    if (moved || yChanged) {
        applyCamera(playerId, camX, y, camZ, FOLLOW_BLEND_MS);
    }
}

function updateAllCameras() {
    for (const playerId in camEnabled) {
        if (!camEnabled[playerId]) continue;
        const [x, y, z] = api.getPosition(playerId);
        updateChunkCamera(playerId, x, y, z);
    }
}

// Détection du changement de chunk / arrêt sur un bloc
onBlockStandStop = (playerId, x, y, z) => {
    updateChunkCamera(playerId, x, y, z);
};

// Suivi continu pendant le déplacement (si ton API appelle onTick / onPlayerMove).
// Si ces événements n'existent pas, ils sont simplement ignorés.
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
        const [x, y, z] = api.getPosition(playerId);

        // On mémorise le chunk actuel SANS repositionner :
        // la vue démarre centrée sur le joueur, pas sur le centre du chunk.
        playerChunks[playerId] = getChunkCoords([x, y, z]);

        // Centrage initial sur le joueur.
        applyCamera(playerId, x, y, z, SNAP_BLEND_MS);

        api.sendMessage(playerId, "Top view enabled", { color: "lime" });
    } else {
        // Retour à la caméra normale
        api.setClientOption(playerId, "gameCamera", {
            mode: "default",
            blendInMs: 300
        });

        delete playerChunks[playerId];
        delete playerCamPos[playerId];
        delete playerCamY[playerId];

        api.sendMessage(playerId, "Top view disabled", { color: "orange" });
    }

    return false;
};

// Nettoyage
onPlayerLeave = (playerId) => {
    delete playerChunks[playerId];
    delete playerCamPos[playerId];
    delete playerCamY[playerId];
    delete camEnabled[playerId];
};
