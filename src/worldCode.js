/*
 * Roomfall — entrée du World Code.
 *
 * Ce fichier ne fait qu'assembler : les modules `src/` contiennent le jeu, et
 * `npm run build` en fait un seul script compact (`world-code/worldCode.js`), à
 * coller dans Bloxd.
 *
 * Les callbacks Bloxd sont déclarés ici, et nulle part ailleurs :
 *
 *   tick                — le monde avance : niveaux, génération, caméra, fondu ;
 *   playerCommand       — /cam et /chunks ;
 *   onPlayerJoin        — un joueur arrive : nouveau niveau, loin de tous les autres ;
 *   onPlayerLeave       — nettoyage ;
 *   onBlockStandStop    — la caméra se remet à jour quand on s'arrête sur un bloc.
 *
 * **Le tick s'appelle `tick`.** Un `onTick` n'est jamais appelé, sans erreur ni
 * message — c'est le piège qui a déjà coûté une soirée à ce projet.
 */

import { CAMERA, DUNGEON } from "./config.js";
import { createCamera } from "./camera.js";
import { createFades } from "./fade.js";
import { createLevels } from "./levels.js";
import { createLoader } from "./loader.js";
import { createTemplates } from "./templates.js";

function log(text) {
  try {
    if (typeof api.log === "function") api.log(`roomfall | ${text}`);
  } catch (_) {
    // Le log ne doit jamais interrompre le tick.
  }
}

const templates = createTemplates({ api, config: DUNGEON, log });

// Les 50 chunks modèles sont demandés dès le chargement du monde : la première
// lecture est la demande d'envoi, et le premier scan trouvera des modèles prêts
// au lieu d'attendre deux ticks.
try {
  templates.warm();
} catch (error) {
  log(`modèles injoignables : ${error && error.message ? error.message : error}`);
}
const loader = createLoader({ api, config: DUNGEON, templates, log });
const fades = createFades({ api });
const levels = createLevels({ api, config: DUNGEON, templates, loader, fades, log });

// Les joueurs qui ont demandé la vue du haut.
const cameraEnabled = new Set();
const camera = createCamera({ api, config: CAMERA, enabled: cameraEnabled });

tick = (ms) => {
  try {
    levels.tick(ms);
  } catch (error) {
    log(`tick des niveaux : ${error && error.message ? error.message : error}`);
  }
  try {
    camera.updateAll();
  } catch (error) {
    log(`tick de la caméra : ${error && error.message ? error.message : error}`);
  }
};

onPlayerJoin = (playerId) => {
  levels.join(playerId);
};

onPlayerLeave = (playerId) => {
  levels.leave(playerId);
  camera.forget(playerId);
  cameraEnabled.delete(playerId);
};

onBlockStandStop = (playerId, x, y, z) => {
  if (cameraEnabled.has(playerId)) camera.update(playerId, [x, y, z]);
};

/** `/chunks info` : l'état du niveau du joueur, sans rien changer. */
function reportLevel(playerId) {
  const say = (text) => api.sendMessage(playerId, text, { color: "aqua" });
  const state = levels.describe(playerId);
  if (!state) {
    say("Aucun niveau : tu n'es pas encore sorti du vide. Tape /chunks.");
    return;
  }
  say(`Niveau ${state.seed} : ${state.rooms} salle(s) sur le chemin, origine `
    + `${state.origin.x}, ${state.origin.z}, sortie ${state.exit.x}, ${state.exit.z}.`);
  say(`Chunks : ${state.built} posé(s) sur ${state.budget}, ${state.decorated} meublé(s), `
    + `${state.queued} en file, ${state.failures} échec(s), ${state.wallCalls} pavé(s) de mur`
    + `${state.capped ? ", budget atteint" : ""}.`);
  say(`Modèles : ${templates.roomCount()} salle(s) + la sortie | api.copyChunk : `
    + `${typeof api.copyChunk === "function" ? "oui" : "NON"} | setBlockRect : `
    + `${typeof api.setBlockRect === "function" ? "oui" : "NON"} | tick : `
    + `${typeof tick === "function" ? "oui" : "NON"}.`);
}

playerCommand = (playerId, cmd) => {
  const parts = String(cmd || "").trim().replace(/^[/!]/, "").split(/\s+/);
  const command = (parts[0] || "").toLowerCase();
  const argument = (parts[1] || "").toLowerCase();

  if (command === "chunks" || command === "level") {
    if (argument === "info" || argument === "etat" || argument === "état") {
      reportLevel(playerId);
      return true;
    }
    // Passage au niveau suivant : fondu au noir, nouvelle zone dans le ciel.
    if (!levels.advance(playerId)) {
      api.sendMessage(playerId, "Un changement de niveau est déjà en cours.", { color: "orange" });
      return true;
    }
    return true;
  }

  if (command !== "cam") return;

  if (cameraEnabled.has(playerId)) {
    camera.disable(playerId);
    cameraEnabled.delete(playerId);
    api.sendMessage(playerId, "Top view disabled", { color: "orange" });
  } else {
    camera.enable(playerId);
    cameraEnabled.add(playerId);
    api.sendMessage(playerId, "Top view enabled", { color: "lime" });
  }
  return true;
};
