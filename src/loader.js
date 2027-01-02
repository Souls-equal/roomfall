/*
 * Le générateur : copier un chunk, puis y dessiner ses murs.
 *
 * Trois faits du moteur gouvernent tout ce fichier :
 *
 *   1. `api.copyChunk(from, to)` copie un chunk entier de 32×32×32 en un appel,
 *      et se termine dans le tick.
 *   2. « Does nothing if the source chunk is not loaded. » Une copie ratée n'est
 *      pas une erreur, c'est un silence : on lit source et destination avant.
 *   3. Un `getBlock` dans un chunk que le serveur n'a pas envoyé **est** la
 *      demande d'envoi, et le chunk répond deux ticks plus tard. C'est ce qui
 *      remplace toute attente et toute minuterie.
 *
 * Seuls les chunks du **chemin** sont construits. Un chunk qui n'est pas sur le
 * chemin reste vide : ses voisines sont murées, donc on ne peut pas y aller.
 *
 * Un chunk passe par quatre états, et aucun n'est sauté :
 *
 *   queued   → dans la file, son chunk de destination a été demandé ;
 *   placing  → la copie est faite, on attend de la voir ;
 *   placed   → la salle est là (relue au tick suivant), murs pas encore écrits ;
 *   decorated→ les murs et, pour la sortie, le portail sont posés.
 */

import { CHUNK_SIZE, DUNGEON } from "./config.js";
import { layoutFor } from "./layout.js";
import { pathCellAt } from "./path.js";
import { applyRects } from "./walls.js";
import { chunkKey, readBlock } from "./util.js";

export function createLoader({ api, config, templates, log }) {
  const say = log || (() => {});
  const bandY = config.bandChunkY * CHUNK_SIZE;

  /** La salle modèle d'une case du chemin : la sortie a la sienne. */
  function templateFor(cell, worldX, worldZ) {
    if (cell && cell.exit) return templates.exitTemplate();
    return templates.forChunk(worldX, worldZ);
  }

  function floorLocalOf(template) {
    const floor = templates.floorOf(template);
    if (!floor || floor.localY === null) return null;
    return floor.localY;
  }

  /** Ce chunk de destination est-il envoyé par le serveur ? */
  function destinationLoaded(worldX, worldZ) {
    const x = worldX * CHUNK_SIZE + CHUNK_SIZE / 2;
    const z = worldZ * CHUNK_SIZE + CHUNK_SIZE / 2;
    for (const localY of [0, CHUNK_SIZE - 1]) {
      if (readBlock(api, x, bandY + localY, z) !== null) return true;
    }
    return false;
  }

  /** Chunks planifiés ou copiés mais pas encore confirmés. */
  function inFlight(level) {
    let count = 0;
    for (const state of level.planned.values()) {
      if (state === "queued" || state === "placing") count += 1;
    }
    return count;
  }

  function stateOf(level, worldX, worldZ) {
    return level.planned.get(chunkKey(worldX, worldZ)) || null;
  }

  /** Met en file les chunks du chemin autour du joueur, du plus proche au plus loin. */
  function planAround(level, playerChunkX, playerChunkZ) {
    const radius = config.viewChunks;
    const candidates = [];
    for (let dx = -radius; dx <= radius; dx += 1) {
      for (let dz = -radius; dz <= radius; dz += 1) {
        candidates.push({
          x: playerChunkX + dx,
          z: playerChunkZ + dz,
          distance: Math.abs(dx) + Math.abs(dz),
        });
      }
    }
    candidates.sort((a, b) => a.distance - b.distance || a.x - b.x || a.z - b.z);

    let budget = config.maxTotalChunks - level.built.size - inFlight(level);

    for (const candidate of candidates) {
      if (budget <= 0) break;
      if (level.queue.length >= config.maxQueued) break;

      const key = chunkKey(candidate.x, candidate.z);
      if (level.planned.has(key)) continue;

      // Hors du chemin : rien à construire. C'est ce qui fait du donjon une
      // suite de salles et pas un tapis.
      const cell = pathCellAt(level, candidate.x, candidate.z);
      if (!cell) continue;

      const template = templateFor(cell, candidate.x, candidate.z);
      if (!template || level.disabled.has(template.index)) continue;

      // Sans son sol, on ne sait ni où le joueur atterrit ni où poser les murs.
      // La lecture faite ici EST la demande d'envoi du chunk du modèle : on
      // laisse donc quelques scans, puis on désactive le modèle plutôt que de
      // sonder un chunk muet toutes les quatre ticks, pour toujours.
      if (floorLocalOf(template) === null) {
        const attempts = (level.templateAttempts.get(template.index) || 0) + 1;
        level.templateAttempts.set(template.index, attempts);
        if (attempts >= config.templateReadAttempts && !level.disabled.has(template.index)) {
          level.disabled.add(template.index);
          level.failures += 1;
          templates.disable(template);
        }
        continue;
      }

      const loaded = destinationLoaded(candidate.x, candidate.z);
      level.ready.set(key, loaded ? level.tick : level.tick + config.chunkLoadTicks);
      if (!loaded) {
        // Pas envoyé : la lecture ci-dessus EST la demande, le prochain scan reprend.
        continue;
      }

      const item = { x: candidate.x, z: candidate.z, template, cell };
      level.planned.set(key, "queued");
      level.items.set(key, item);
      level.queue.push(item);
      budget -= 1;
    }
  }

  /** Copie un chunk de la file, ou le laisse tomber parce qu'il n'y a rien à faire. */
  function placeOne(level) {
    const item = level.queue.shift();
    if (!item) return false;

    const key = chunkKey(item.x, item.z);
    const state = level.planned.get(key);
    if (state === "placing" || state === "placed" || state === "decorated") return false;

    if (level.disabled.has(item.template.index)) {
      level.planned.delete(key);
      return false;
    }

    const readyAt = level.ready.get(key);
    if (readyAt === undefined) {
      level.planned.delete(key);
      return false;
    }
    if (level.tick < readyAt) {
      // Pas encore prêt : on le remet en file SANS oublier son état, sinon le
      // prochain scan le planifierait une seconde fois.
      level.queue.push(item);
      return false;
    }
    level.ready.delete(key);

    // La source d'abord : `copyChunk` ne fait rien depuis un chunk non chargé,
    // sans le dire.
    if (!templates.sourceLoaded(item.template)) {
      level.planned.delete(key);
      const attempts = (level.templateAttempts.get(item.template.index) || 0) + 1;
      level.templateAttempts.set(item.template.index, attempts);
      if (attempts < config.templateReadAttempts) {
        // La lecture est aussi la demande d'envoi : une seconde chance n'est pas
        // de l'optimisme, c'est la seule façon qu'un modèle en retard serve.
        level.queue.push(item);
        return false;
      }
      level.disabled.add(item.template.index);
      level.failures += 1;
      templates.disable(item.template);
      return false;
    }
    level.templateAttempts.delete(item.template.index);

    if (typeof api.copyChunk !== "function") {
      if (!level.copyUnavailable) {
        level.copyUnavailable = true;
        say("api.copyChunk est absent : la génération est arrêtée");
      }
      level.planned.delete(key);
      return false;
    }

    api.copyChunk(item.template.src, [item.x * CHUNK_SIZE, bandY, item.z * CHUNK_SIZE]);
    level.planned.set(key, "placing");
    level.placingSince.set(key, level.tick);
    return true;
  }

  /** La salle est-elle arrivée ? Une lecture, au bloc de sol de la destination. */
  function roomLanded(item, floorLocal) {
    const x = item.x * CHUNK_SIZE + CHUNK_SIZE / 2;
    const z = item.z * CHUNK_SIZE + CHUNK_SIZE / 2;
    const name = readBlock(api, x, bandY + floorLocal, z);
    if (name === null) return false;
    const templateFloor = templates.floorOf(item.template);
    if (!templateFloor || !templateFloor.name) return true;
    return name === templateFloor.name;
  }

  /**
   * Relit les copies, puis dessine les murs des salles confirmées.
   *
   * Une copie faite dans le tick n'est pas encore visible : la confirmation se
   * fait au tick suivant, jamais dans le sien. Une salle toujours invisible après
   * `chunkLoadTicks` manque vraiment ; le prochain scan la remettra en file.
   */
  function verifyAndDecorate(level) {
    for (const [key, state] of level.planned) {
      const item = level.items.get(key);
      if (!item) continue;
      const floorLocal = floorLocalOf(item.template);

      if (state === "placing") {
        const since = level.placingSince.get(key);
        if (since === undefined || level.tick <= since) continue;
        if (floorLocal !== null && roomLanded(item, floorLocal)) {
          level.planned.set(key, "placed");
          level.built.add(key);
          level.placingSince.delete(key);
          continue;
        }
        if (level.tick - since < config.chunkLoadTicks) continue;
        level.planned.delete(key);
        level.items.delete(key);
        level.placingSince.delete(key);
        level.failures += 1;
        continue;
      }

      if (state === "placed") {
        // Les murs ont besoin du sol : il est lu dans le modèle, et il peut
        // arriver un tick après la salle.
        if (floorLocal === null) continue;
        const rects = layoutFor({
          chunkX: item.x,
          chunkZ: item.z,
          floorLocal,
          doors: item.cell.doors,
          exit: Boolean(item.cell.exit),
        });
        applyRects(api, rects, config.maxBlocksPerCall);
        level.planned.set(key, "decorated");
        level.decorated.add(key);
        level.wallCalls += rects.length;
      }
    }
  }

  /** Un tick de génération pour un niveau : scan, copie, vérification. */
  function tick(level, playerChunkX, playerChunkZ) {
    level.tick += 1;

    if (level.copyUnavailable) return;
    if (!level.capped && level.built.size >= config.maxTotalChunks) {
      level.capped = true;
      level.queue.length = 0;
      say(`niveau ${level.seed} : budget de ${config.maxTotalChunks} chunks atteint`);
    }

    if (!level.capped && (level.tick === 1 || level.tick % config.scanTicks === 0)) {
      planAround(level, playerChunkX, playerChunkZ);
    }
    if (!level.capped) {
      for (let copy = 0; copy < config.copiesPerTick; copy += 1) placeOne(level);
    }
    verifyAndDecorate(level);
  }

  return { tick, planAround, placeOne, verifyAndDecorate, stateOf, floorLocalOf, inFlight };
}
