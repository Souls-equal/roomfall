/*
 * Roomfall — l'outil qui construit les salles modèles.
 *
 * **Ce fichier est un second World Code, complètement autonome.** Il ne copie
 * aucun chunk, ne connaît ni les joueurs ni la caméra : il écrit des blocs, et
 * c'est tout. On le colle seul dans un monde vide, on charge, les 49 salles du
 * rectangle se construisent, puis on le retire.
 *
 *   npm run build  →  world-code/templateBuilder.js
 *
 * Ce qu'il écrit dans chaque chunk de modèle (la géométrie est dans
 * `src/templatePlan.js`, pour être testable sans monde) :
 *
 *   - un socle de Bedrock au fond du chunk, et un sol par-dessus, sur les 32×32
 *     blocs — les couloirs ont donc un plancher jusqu'au bord du chunk ;
 *   - les quatre murs de la salle, de la hauteur de `ROOM.wallHeight`, troués de
 *     leurs quatre portes (4 blocs de large, 3 de haut), une au centre de chaque
 *     face — exactement la géométrie que le générateur rebouche ou borde.
 *
 * Avant d'écrire, il efface l'anneau de murs : relancer l'outil corrige une salle
 * au lieu d'en superposer une deuxième.
 *
 * Le générateur (`worldCode.js`) lit ce monde-là. Les deux ne se parlent que par
 * ce fichier de config partagé, et par ces blocs.
 */

import { CHUNK_SIZE, DUNGEON, ROOM, TEMPLATE } from "./config.js";
import { roomTemplateChunks } from "./templates.js";
import { slicesFor } from "./templatePlan.js";
import { readBlock } from "./util.js";

function log(text) {
  try {
    if (typeof api.log === "function") api.log(`roomfall/templates | ${text}`);
  } catch (_) {
    // Un log ne doit jamais arrêter le chantier.
  }
}

function say(playerId, text, color) {
  try {
    api.sendMessage(playerId, text, { color: color || "aqua" });
  } catch (_) {}
}

/* --------------------------------------------------------------------------
 * Le chantier
 *
 * Une seule salle à la fois, du plus proche au plus loin : on demande son chunk
 * (une lecture EST la demande), on attend qu'il réponde, on écrit son plan par
 * tranches, et on passe à la suivante. Rien n'est écrit dans un chunk qui n'a pas
 * répondu : `setBlockRect` y serait perdu sans le dire.
 * ------------------------------------------------------------------------ */

const chunks = roomTemplateChunks();
const todo = [];
let work = null; // { index, chunk, slices, written, attempt, probeAt, total }
let finished = false;
let calls = 0;
let clock = 0;

function startAll() {
  todo.length = 0;
  for (let index = 0; index < chunks.length; index += 1) todo.push(index);
  work = null;
  finished = false;
  calls = 0;
  log(`chantier démarré : ${todo.length} salles`);
}

function nextChunk() {
  const index = todo.shift();
  if (index === undefined) {
    work = null;
    finished = true;
    return false;
  }
  const chunk = chunks[index];
  const slices = slicesFor(chunk);
  work = {
    index,
    chunk,
    slices,
    written: 0,
    total: slices.length,
    attempt: 0,
    probeAt: clock,
    loaded: false,
    failed: false,
  };
  return true;
}

/** Un tick de chantier : sonder, puis écrire `callsPerTick` tranches. */
function buildTick() {
  clock += 1;
  if (finished) return;

  if (!work && !nextChunk()) return;

  if (!work.loaded) {
    if (clock < work.probeAt) return;
    const [chunkX, chunkY, chunkZ] = work.chunk;
    const probe = readBlock(api, chunkX * CHUNK_SIZE, chunkY * CHUNK_SIZE, chunkZ * CHUNK_SIZE);
    if (probe === null) {
      work.attempt += 1;
      work.probeAt = clock + TEMPLATE.probeTicks;
      if (work.attempt === TEMPLATE.probeAttempts) {
        work.failed = true;
        log(`chunk ${chunkX}, ${chunkY}, ${chunkZ} muet après ${TEMPLATE.probeAttempts} essais : sauté`);
        work = null;
      }
      return;
    }
    work.loaded = true;
  }

  for (let call = 0; call < TEMPLATE.callsPerTick && work.slices.length > 0; call += 1) {
    const slice = work.slices.shift();
    try {
      api.setBlockRect(slice.min, slice.max, slice.block);
      calls += 1;
      work.written += 1;
    } catch (error) {
      log(`écriture refusée (${slice.size} blocs) : ${error && error.message ? error.message : error}`);
    }
  }

  if (work.slices.length === 0) {
    const done = chunks.length - todo.length;
    if (done % 7 === 0 || todo.length === 0) log(`salles bâties : ${done}/${chunks.length}`);
    work = null;
    if (todo.length === 0) {
      finished = true;
      log(`terminé : ${chunks.length} salles construites, ${calls} écritures`);
    }
  }
}

function report(playerId) {
  const built = chunks.length - todo.length;
  const current = work ? work.chunk.join(", ") : "aucune";
  say(playerId, `Salles modèles : ${built}/${chunks.length} bâties`
    + `${finished ? " (terminé)" : ""}, chantier ${current}, ${calls} écritures.`);
  say(playerId, `Rectangle : x ${chunks[0][0]}..${chunks[chunks.length - 1][0]}, z `
    + `${chunks[0][2]}..${chunks[chunks.length - 1][2]}, à l'étage 0.`);
  say(playerId, `Sol : ${TEMPLATE.floorBlock} (local ${TEMPLATE.floorLocal}) | murs : ${ROOM.wallBlock} `
    + `| portes : ${ROOM.doorWidth}×${ROOM.doorHeight}, une par face.`);
}

// --- Les callbacks Bloxd -----------------------------------------------------
// **Ce fichier s'appelle `tick` et se colle seul** : collé avec worldCode.js dans
// le même monde, le second écrase le premier.

if (TEMPLATE.autoStart) startAll();

tick = () => {
  try {
    buildTick();
  } catch (error) {
    log(`tick du chantier : ${error && error.message ? error.message : error}`);
  }
};

playerCommand = (playerId, cmd) => {
  const parts = String(cmd || "").trim().replace(/^[/!]/, "").split(/\s+/);
  const command = (parts[0] || "").toLowerCase();
  const argument = (parts[1] || "").toLowerCase();
  if (command !== "templates" && command !== "salles") return;

  if (argument === "info" || argument === "etat" || argument === "état") {
    report(playerId);
    return true;
  }
  if (argument === "stop") {
    finished = true;
    say(playerId, "Chantier arrêté. /templates le reprend depuis le début.", "orange");
    return true;
  }
  startAll();
  say(playerId, "Chantier relancé : les 49 salles se construisent.", "lime");
  return true;
};
