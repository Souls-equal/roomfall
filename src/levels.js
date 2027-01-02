/*
 * Les niveaux : un par joueur, chacun dans son coin de ciel.
 *
 * Un niveau, c'est :
 *
 *   - une **origine** tirée au hasard dans ±100 000 blocs. Deux joueurs ne se
 *     croisent donc jamais, et un niveau repart toujours d'une zone neuve ;
 *   - un **chemin** de 6 à 10 salles (`path.js`), tiré par un générateur
 *     reproductible ;
 *   - une **sortie** : la dernière salle du chemin, avec un carré de portail au
 *     sol. Marcher dessus passe au niveau suivant — fondu au noir, nouvelle
 *     origine au hasard, écran qui se rallume.
 *
 * La génération ne construit que les chunks du chemin autour du joueur : les
 * autres restent vides, et les murs les rendent inaccessibles.
 */

import { CHUNK_SIZE, DUNGEON, FADE } from "./config.js";
import { onPortal, roomLevels } from "./layout.js";
import { buildPath, pathCellAt } from "./path.js";
import { chunkKey, randomInt, readPlayerIds, readPosition, seededRandom } from "./util.js";

export function createLevels({ api, config, templates, loader, fades, log }) {
  const say = log || (() => {});
  const levels = new Map();
  const arrivals = new Map();
  const knownPlayers = new Set();
  const warned = new Map();
  let now = 0;

  function drawOriginChunk() {
    const span = config.originChunkMax - config.originChunkMin + 1;
    return config.originChunkMin + Math.floor(Math.random() * span);
  }

  function templateOf(cell, chunkX, chunkZ) {
    return cell && cell.exit ? templates.exitTemplate() : templates.forChunk(chunkX, chunkZ);
  }

  /** Le centre de la salle d'une case, à la hauteur de son sol lu dans le modèle. */
  function roomCentre(chunkX, chunkZ, floorLocal) {
    const { floorY } = roomLevels(floorLocal);
    return [
      chunkX * CHUNK_SIZE + CHUNK_SIZE / 2,
      floorY + config.landingAboveFloor,
      chunkZ * CHUNK_SIZE + CHUNK_SIZE / 2,
    ];
  }

  /** Le sol d'une case, ou `null` tant que son modèle n'est pas lisible. */
  function floorOfCell(chunkX, chunkZ, cell) {
    const template = templateOf(cell, chunkX, chunkZ);
    if (!template) return null;
    return loader.floorLocalOf(template);
  }

  function startPosition(level) {
    const floor = floorOfCell(level.origin.x, level.origin.z, level.cells[0]);
    return roomCentre(level.origin.x, level.origin.z, floor === null ? 0 : floor);
  }

  function newLevel() {
    const seed = (Math.random() * 0x100000000) >>> 0;
    const rng = seededRandom(seed ^ 0x9e3779b9);
    const rooms = randomInt(rng, config.pathMinRooms, config.pathMaxRooms);
    const built = buildPath(seed, rooms);
    return {
      seed,
      origin: { x: drawOriginChunk(), z: drawOriginChunk() },
      cells: built.cells,
      path: built.path,
      exitIndex: built.exitIndex,
      // État de la file, remis à neuf à chaque niveau.
      tick: 0,
      planned: new Map(),
      items: new Map(),
      ready: new Map(),
      placingSince: new Map(),
      queue: [],
      built: new Set(),
      decorated: new Set(),
      disabled: new Set(),
      templateAttempts: new Map(),
      failures: 0,
      wallCalls: 0,
      capped: false,
      copyUnavailable: false,
    };
  }

  /** Installe un joueur dans un niveau neuf et l'y téléporte. */
  function enter(playerId) {
    const level = newLevel();
    levels.set(playerId, level);
    // Téléportation approximative : la salle n'existe pas encore. La position
    // exacte est posée dès que la salle du départ est construite.
    try {
      api.setPosition(playerId, startPosition(level));
    } catch (_) {
      return level;
    }
    arrivals.set(playerId, { deadline: now + FADE.arrivalTimeoutMs });
    return level;
  }

  function join(playerId) {
    knownPlayers.add(playerId);
    levels.delete(playerId);
    arrivals.delete(playerId);
    enter(playerId);
  }

  function leave(playerId) {
    knownPlayers.delete(playerId);
    levels.delete(playerId);
    arrivals.delete(playerId);
    warned.delete(playerId);
    fades.clear(playerId);
  }

  function warn(playerId, text) {
    const last = warned.get(playerId) || -200;
    if (now - last < 200) return;
    warned.set(playerId, now);
    try {
      api.sendMessage(playerId, text, { color: "orange" });
    } catch (_) {}
  }

  /** Fondu au noir, puis nouveau niveau : c'est le passage à l'étage suivant. */
  function advance(playerId) {
    if (!levels.has(playerId)) return false;
    return fades.start(playerId, () => {
      enter(playerId);
    });
  }

  /** Dès que la salle de départ est construite, le joueur y est posé au sol. */
  function handleArrival(playerId, level) {
    const arrival = arrivals.get(playerId);
    if (!arrival) return;
    const startKey = chunkKey(level.origin.x, level.origin.z);
    if (level.planned.get(startKey) !== "decorated" && now < arrival.deadline) return;
    try {
      api.setPosition(playerId, startPosition(level));
    } catch (_) {
      // Joueur parti entre-temps.
    }
    arrivals.delete(playerId);
    fades.release(playerId);
  }

  /** Le joueur marche-t-il sur le portail de la sortie ? */
  function handlePortal(playerId, level, position) {
    if (fades.isFading(playerId) || arrivals.has(playerId)) return;
    const exitCell = level.cells[level.exitIndex];
    const exitX = level.origin.x + exitCell.x;
    const exitZ = level.origin.z + exitCell.z;
    const chunkX = Math.floor(position[0] / CHUNK_SIZE);
    const chunkZ = Math.floor(position[2] / CHUNK_SIZE);
    if (chunkX !== exitX || chunkZ !== exitZ) return;
    if (level.planned.get(chunkKey(exitX, exitZ)) !== "decorated") return;
    const floor = floorOfCell(exitX, exitZ, exitCell);
    if (floor === null) return;
    if (!onPortal(position, exitX, exitZ, floor)) return;
    say(`niveau ${level.seed} terminé par ${playerId}`);
    advance(playerId);
  }

  /**
   * Un joueur qui passe sous le sol de sa salle est remis dedans.
   *
   * La fenêtre est étroite : juste sous le sol, jamais tout en bas du monde, et
   * jamais pendant un fondu (la téléportation du niveau suivant est en cours).
   */
  function guardFall(playerId, level, position) {
    if (fades.isFading(playerId) || arrivals.has(playerId)) return;
    const chunkX = Math.floor(position[0] / CHUNK_SIZE);
    const chunkZ = Math.floor(position[2] / CHUNK_SIZE);
    const cell = pathCellAt(level, chunkX, chunkZ);
    if (!cell) {
      // Sorti du chemin (ne devrait pas arriver, les murs sont là) : on le
      // ramène au départ de son niveau plutôt que de le laisser tomber.
      if (position[1] < DUNGEON.bandChunkY * CHUNK_SIZE - 2 * CHUNK_SIZE) advance(playerId);
      return;
    }
    const floor = floorOfCell(chunkX, chunkZ, cell);
    if (floor === null) return;
    const { floorY } = roomLevels(floor);
    if (position[1] >= floorY - config.fallMargin) return;
    if (position[1] <= floorY - 2 * CHUNK_SIZE) {
      // Chute longue : on repart d'un niveau neuf, écran noir.
      advance(playerId);
      return;
    }
    try {
      api.setPosition(playerId, roomCentre(chunkX, chunkZ, floor));
      warn(playerId, "Tu es tombé : remis dans la salle.");
    } catch (_) {}
  }

  function tick(elapsedMs) {
    now += Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 50;
    fades.tick(elapsedMs);

    for (const playerId of readPlayerIds(api, knownPlayers)) {
      const level = levels.get(playerId);
      if (!level) {
        join(playerId);
        continue;
      }
      const position = readPosition(api, playerId);
      if (!position) continue;

      loader.tick(level, Math.floor(position[0] / CHUNK_SIZE), Math.floor(position[2] / CHUNK_SIZE));
      handleArrival(playerId, level);
      handlePortal(playerId, level, position);
      guardFall(playerId, level, position);
    }
  }

  /** L'état d'un niveau, pour `/chunks info`. */
  function describe(playerId) {
    const level = levels.get(playerId);
    if (!level) return null;
    const exitCell = level.cells[level.exitIndex];
    return {
      seed: level.seed,
      origin: level.origin,
      rooms: level.cells.length,
      built: level.built.size,
      decorated: level.decorated.size,
      queued: level.queue.length,
      failures: level.failures,
      wallCalls: level.wallCalls,
      capped: level.capped,
      budget: DUNGEON.maxTotalChunks,
      exit: { x: level.origin.x + exitCell.x, z: level.origin.z + exitCell.z },
    };
  }

  return { tick, join, leave, advance, describe, levels, arrivals, knownPlayers, startPosition, fades };
}
