const CHUNK_SIZE = 32;

const playerChunks = {};
const camEnabled = {};

function getChunkCoords(pos) {
    return [
        Math.floor(pos[0] / CHUNK_SIZE),
        Math.floor(pos[1] / CHUNK_SIZE),
        Math.floor(pos[2] / CHUNK_SIZE)
    ];
}

function updateChunkCamera(playerId, x, y, z) {
    if (!camEnabled[playerId]) return;

    const chunk = getChunkCoords([x, y, z]);
    const previous = playerChunks[playerId];

    if (
        previous &&
        previous[0] === chunk[0] &&
        previous[1] === chunk[1] &&
        previous[2] === chunk[2]
    ) return;

    playerChunks[playerId] = chunk;

    const center = [
        chunk[0] * CHUNK_SIZE + 16,
        y + 13.5,
        chunk[2] * CHUNK_SIZE + 16
    ];

    api.setCameraDirection(playerId, [0,0,1])

    api.setClientOption(playerId, "gameCamera", {
        mode: "fixed",
        playerFacing:"cursor",
        position: center,
        lookDirection: [0, -1, 0],
        fov: 70
    });
}

// Détection du changement de chunk
onBlockStandStop = (playerId, x, y, z) => {
    updateChunkCamera(playerId, x, y, z);
};

// Commande /cam
playerCommand = (playerId, cmd) => {
    if (cmd.trim().toLowerCase() !== "cam") return;

    camEnabled[playerId] = !camEnabled[playerId];

    if (camEnabled[playerId]) {
        // Force une actualisation de la caméra
        delete playerChunks[playerId];

        const [x, y, z] = api.getPosition(playerId);
        updateChunkCamera(playerId, x, y, z);

        api.sendMessage(playerId, "Top view enabled", { color: "lime" });
    } else {
        // Retour à la caméra normale
        api.setClientOption(playerId, "gameCamera", {
            mode: "default",
            blendInMs: 300
        });

        delete playerChunks[playerId];

        api.sendMessage(playerId, "Top view disabled", { color: "orange" });
    }

    return false;
};

// Nettoyage
onPlayerLeave = (playerId) => {
    delete playerChunks[playerId];
    delete camEnabled[playerId];
};
