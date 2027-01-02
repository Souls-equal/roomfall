/*
 * Un faux serveur Bloxd, pour les tests.
 *
 * Il reproduit les trois comportements sur lesquels tout le générateur repose :
 *
 *   - `copyChunk` depuis un chunk non chargé ne fait **rien**, en silence ;
 *   - une copie dans un chunk de destination non envoyé est ignorée ;
 *   - une lecture dans un chunk non envoyé EST la demande d'envoi, et le chunk
 *     répond deux ticks plus tard.
 *
 * `setBlockRect` refuse plus de 360 blocs par appel, comme l'API : un test qui
 * passerait avec une limite ignorée ne prouverait rien.
 */

import { CHUNK_SIZE, ROOM } from "../src/config.js";

export const SIZE = CHUNK_SIZE;
export const MAX_BLOCKS_PER_CALL = 360;
export const BAND_CHUNK_Y = 2;

const key = (x, y, z) => `${x},${y},${z}`;
const chunkOf = (x, y, z) => `${Math.floor(x / SIZE)},${Math.floor(y / SIZE)},${Math.floor(z / SIZE)}`;

export function createFakeWorld({ roomFloors = true } = {}) {
  const chunks = new Map();
  const blocks = new Map();
  const events = {
    copies: [],
    rects: [],
    clientOptions: [],
    messages: [],
    logs: [],
    positions: [],
  };
  let tick = 0;
  let player = [0, 0, 0];

  function chunkState(x, y, z) {
    const id = chunkOf(x, y, z);
    let state = chunks.get(id);
    if (!state) {
      state = { loaded: false, loadsAt: Infinity };
      chunks.set(id, state);
    }
    return state;
  }

  function setBlock(x, y, z, name) {
    blocks.set(key(x, y, z), name);
  }

  function getBlock(x, y, z) {
    const state = chunkState(x, y, z);
    if (!state.loaded) {
      if (state.loadsAt === Infinity) state.loadsAt = tick + 2;
      return null;
    }
    return blocks.get(key(x, y, z)) || "Air";
  }

  // --- Les 49 salles modèles ---
  //
  // Chaque modèle est une salle complète, comme celles construites à la main dans
  // le monde : Bedrock au fond, un sol, et quatre murs de 4 blocs troués de quatre
  // portes de 4 blocs de large et 3 de haut, une au centre de chaque face. Le
  // générateur ne dessine jamais ces murs : il les reçoit par la copie, puis
  // rebouche les portes qui ne mènent nulle part.
  const templateChunks = [];
  if (roomFloors) {
    const wallBottom = 2; // floorLocal 1, plus un bloc
    for (let x = -17; x <= -11; x += 1) {
      for (let z = -4; z <= 2; z += 1) {
        const baseX = x * SIZE;
        const baseZ = z * SIZE;
        for (let dx = 0; dx < SIZE; dx += 1) {
          for (let dz = 0; dz < SIZE; dz += 1) {
            for (let y = 0; y < SIZE; y += 1) setBlock(baseX + dx, y, baseZ + dz, "Air");
            setBlock(baseX + dx, 0, baseZ + dz, "Bedrock");
            setBlock(baseX + dx, 1, baseZ + dz, "Grass Block");
          }
        }
        for (let tall = 0; tall < ROOM.wallHeight; tall += 1) {
          const y = wallBottom + tall;
          const inside = tall < ROOM.doorHeight;
          for (let dx = ROOM.minX; dx <= ROOM.maxX; dx += 1) {
            const inDoorway = dx >= 14 && dx <= 17 && inside;
            if (!inDoorway) {
              setBlock(baseX + dx, y, baseZ + ROOM.minZ, ROOM.wallBlock);
              setBlock(baseX + dx, y, baseZ + ROOM.maxZ, ROOM.wallBlock);
            }
          }
          for (let dz = ROOM.minZ; dz <= ROOM.maxZ; dz += 1) {
            const inDoorway = dz >= 14 && dz <= 17 && inside;
            if (!inDoorway) {
              setBlock(baseX + ROOM.minX, y, baseZ + dz, ROOM.wallBlock);
              setBlock(baseX + ROOM.maxX, y, baseZ + dz, ROOM.wallBlock);
            }
          }
        }
        chunks.set(`${x},0,${z}`, { loaded: true, loadsAt: 0 });
        templateChunks.push([x, 0, z]);
      }
    }
  }

  const api = {
    getBlock,
    setBlock: (x, y, z, name) => setBlock(x, y, z, name),
    setBlockRect: (min, max, name) => {
      const volume = (max[0] - min[0] + 1) * (max[1] - min[1] + 1) * (max[2] - min[2] + 1);
      if (volume > MAX_BLOCKS_PER_CALL) {
        throw new Error(`setBlockRect refuse ${volume} blocs (limite ${MAX_BLOCKS_PER_CALL})`);
      }
      events.rects.push({ min: [...min], max: [...max], name, volume });
      for (let x = min[0]; x <= max[0]; x += 1) {
        for (let y = min[1]; y <= max[1]; y += 1) {
          for (let z = min[2]; z <= max[2]; z += 1) setBlock(x, y, z, name);
        }
      }
    },
    copyChunk: (from, to) => {
      const source = chunkState(from[0], from[1], from[2]);
      const destination = chunkState(to[0], to[1], to[2]);
      if (!source.loaded || !destination.loaded) {
        events.copies.push({ from, to, done: false });
        return;
      }
      events.copies.push({ from, to, done: true });
      for (let dx = 0; dx < SIZE; dx += 1) {
        for (let dy = 0; dy < SIZE; dy += 1) {
          for (let dz = 0; dz < SIZE; dz += 1) {
            const name = blocks.get(key(from[0] + dx, from[1] + dy, from[2] + dz)) || "Air";
            setBlock(to[0] + dx, to[1] + dy, to[2] + dz, name);
          }
        }
      }
    },
    getPlayerIds: () => ["p1"],
    getPosition: () => player.slice(),
    setPosition: (playerId, position) => {
      player = position.slice();
      events.positions.push(position.slice());
    },
    setClientOption: (playerId, option, value) => {
      events.clientOptions.push({ playerId, option, value });
    },
    sendMessage: (playerId, text) => events.messages.push(text),
    log: (text) => events.logs.push(text),
  };

  return {
    api,
    events,
    templateChunks,
    blockAt: (x, y, z) => getBlock(x, y, z),
    /** Ce qui est réellement écrit, sans passer par la notion de chunk envoyé. */
    storedBlock: (x, y, z) => blocks.get(key(x, y, z)) || "Air",
    setPlayer: (position) => {
      player = position.slice();
    },
    player: () => player.slice(),
    tick: () => tick,
    advance(ticks = 1) {
      for (let step = 0; step < ticks; step += 1) {
        tick += 1;
        for (const state of chunks.values()) {
          if (!state.loaded && tick >= state.loadsAt) state.loaded = true;
        }
      }
    },
    loadedChunks: () => [...chunks.entries()].filter(([, state]) => state.loaded).length,
    /** Le dernier réglage de teinte envoyé pour un joueur. */
    lastTint: (playerId) => {
      const found = events.clientOptions.filter((entry) => entry.option === "cameraTint" && entry.playerId === playerId);
      return found.length ? found[found.length - 1].value : undefined;
    },
  };
}
