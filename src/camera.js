/*
 * La caméra vue du haut.
 *
 *   - dans la salle (x 6..25, z 9..22 du chunk du joueur) : caméra `fixed`
 *     centrée sur la salle ; elle ne bouge pas, seule la hauteur suit le joueur ;
 *   - dans les couloirs : caméra `follow` native, que le client anime tout seul.
 *
 * Les deux sont légèrement inclinées vers -z : une caméra qui regarde
 * exactement à la verticale n'a pas de « haut », le moteur prend alors le regard
 * du joueur comme référence, et l'image tourne. Rien à voir avec
 * `api.setCameraDirection`, qui tourne le *joueur*, pas la caméra.
 */

import { CHUNK_SIZE, ROOM } from "./config.js";
import { readPosition } from "./util.js";

export function createCamera({ api, config, enabled }) {
  const mode = new Map();
  const roomChunk = new Map();
  const lastY = new Map();

  const tilt = -config.tilt;

  /** Un réglage client ne doit jamais interrompre le tick : joueur parti = silence. */
  function setOption(playerId, option, value) {
    try {
      api.setClientOption(playerId, option, value);
    } catch (_) {}
  }

  function applyRoom(playerId, chunkX, chunkZ, playerY, blendMs) {
    const centreX = chunkX * CHUNK_SIZE + (ROOM.minX + ROOM.maxX) / 2;
    const centreZ = chunkZ * CHUNK_SIZE + (ROOM.minZ + ROOM.maxZ) / 2;
    setOption(playerId, "gameCamera", {
      mode: "fixed",
      playerFacing: "cursor",
      position: [centreX, playerY + config.height, centreZ + tilt],
      lookAt: [centreX, playerY, centreZ],
      fov: config.fov,
      blendInMs: blendMs,
    });
    mode.set(playerId, "room");
    roomChunk.set(playerId, [chunkX, chunkZ]);
    lastY.set(playerId, playerY);
  }

  function applyFollow(playerId, blendMs) {
    setOption(playerId, "gameCamera", {
      mode: "follow",
      playerFacing: "cursor",
      offset: [0, config.height, tilt],
      fov: config.fov,
      blendInMs: blendMs,
    });
    mode.set(playerId, "corridor");
    roomChunk.delete(playerId);
  }

  function update(playerId, position) {
    if (!enabled.has(playerId)) return;
    const x = position[0];
    const y = position[1];
    const z = position[2];
    const chunkX = Math.floor(x / CHUNK_SIZE);
    const chunkZ = Math.floor(z / CHUNK_SIZE);
    const localX = x - chunkX * CHUNK_SIZE;
    const localZ = z - chunkZ * CHUNK_SIZE;

    const inRoom =
      localX >= ROOM.minX && localX <= ROOM.maxX &&
      localZ >= ROOM.minZ && localZ <= ROOM.maxZ;

    if (!inRoom) {
      if (mode.get(playerId) !== "corridor") applyFollow(playerId, config.followBlendMs);
      return;
    }

    const previous = roomChunk.get(playerId);
    const sameRoom = mode.get(playerId) === "room" && previous && previous[0] === chunkX && previous[1] === chunkZ;
    if (!sameRoom) {
      applyRoom(playerId, chunkX, chunkZ, y, config.roomBlendMs);
      return;
    }
    if (lastY.get(playerId) !== y) applyRoom(playerId, chunkX, chunkZ, y, config.yBlendMs);
  }

  function updateAll() {
    for (const playerId of enabled) {
      const position = readPosition(api, playerId);
      if (!position) continue;
      update(playerId, position);
    }
  }

  function enable(playerId) {
    enabled.add(playerId);
    mode.delete(playerId);
    roomChunk.delete(playerId);
    lastY.delete(playerId);
    const position = readPosition(api, playerId);
    if (position) update(playerId, position);
  }

  function disable(playerId) {
    enabled.delete(playerId);
    mode.delete(playerId);
    roomChunk.delete(playerId);
    lastY.delete(playerId);
    setOption(playerId, "gameCamera", { mode: "default", blendInMs: 300 });
  }

  function forget(playerId) {
    enabled.delete(playerId);
    mode.delete(playerId);
    roomChunk.delete(playerId);
    lastY.delete(playerId);
  }

  return { update, updateAll, enable, disable, forget };
}
