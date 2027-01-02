/* Petites fonctions pures : hash stable, tirage reproductible, clés de chunk. */

export function chunkKey(chunkX, chunkZ) {
  return `${chunkX}|${chunkZ}`;
}

export function parseChunkKey(key) {
  const separator = key.indexOf("|");
  return {
    x: Number(key.slice(0, separator)),
    z: Number(key.slice(separator + 1)),
  };
}

/** Hash stable et bien mélangé : mêmes entrées, même nombre, toujours. */
export function hashOf(text) {
  let hash = 2166136261;
  const source = String(text);
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 2246822507) >>> 0;
  hash ^= hash >>> 13;
  return hash >>> 0;
}

/** Générateur reproductible (mulberry32) : un niveau se rejoue à l'identique. */
export function seededRandom(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomInt(rng, min, max) {
  return min + Math.floor(rng() * (max - min + 1));
}

/** Position lisible, ou `null` (joueur parti entre deux appels). */
export function readPosition(api, playerId) {
  try {
    const pos = api.getPosition(playerId);
    if (!pos || !Array.isArray(pos) || pos.length !== 3) return null;
    if (pos.some((value) => typeof value !== "number" || !Number.isFinite(value))) return null;
    return pos;
  } catch (_) {
    return null;
  }
}

/** Une lecture de bloc qui ne jette jamais : `null` = chunk pas envoyé. */
export function readBlock(api, x, y, z) {
  try {
    const name = api.getBlock(x, y, z);
    return typeof name === "string" ? name : null;
  } catch (_) {
    return null;
  }
}

/** Les joueurs en ligne, avec repli sur ceux vus par join/leave. */
export function readPlayerIds(api, knownPlayers) {
  const ids = [];
  try {
    if (typeof api.getPlayerIds === "function") {
      const list = api.getPlayerIds();
      if (Array.isArray(list)) for (const id of list) ids.push(id);
    }
  } catch (_) {
    // API absente : on se rabat sur les joueurs vus.
  }
  if (ids.length > 0) {
    for (const id of ids) knownPlayers.add(id);
    return ids;
  }
  return Array.from(knownPlayers);
}
