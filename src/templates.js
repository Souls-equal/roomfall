/*
 * Où sont les salles modèles, et laquelle reçoit chaque chunk.
 *
 * Un modèle est un **chunk Bloxd entier** — 32×32×32 blocs — construit à la main
 * dans le monde et référencé **par sa coordonnée de chunk**. Le générateur ne lit
 * jamais ses blocs pour le construire : il copie le chunk d'un seul appel.
 *
 * Seule exception, et elle sert à deux choses : la colonne du centre de la salle
 * est lue pour connaître son **sol** (premier bloc qui n'est ni de l'air ni du
 * socle en Bedrock). Ce sol donne la hauteur d'atterrissage du joueur ; il est
 * lu, jamais configuré, donc il suit les modèles si tu les déplaces.
 */

import { CHUNK_SIZE } from "./config.js";
import { hashOf, readBlock } from "./util.js";

// Les salles d'origine : le rectangle [-17, 0, -4] → [-11, 0, 2], soit 49 chunks.
export const TEMPLATE_X = [-17, -11];
export const TEMPLATE_Y = 0;
export const TEMPLATE_Z = [-4, 2];

// La salle de sortie : toujours le même chunk, avec les portails écrits à son
// sol par le générateur. C'est volontairement une des salles du rectangle, pour
// que la sortie n'ait pas besoin d'un chunk de plus — remplace cette coordonnée
// le jour où tu construis une vraie salle de sortie.
export const EXIT_TEMPLATE_CHUNK = [-11, 0, -4];

function toTemplate(index, chunk) {
  return {
    index,
    chunk: [chunk[0], chunk[1], chunk[2]],
    src: [chunk[0] * CHUNK_SIZE, chunk[1] * CHUNK_SIZE, chunk[2] * CHUNK_SIZE],
  };
}

/** Tous les chunks du rectangle, dans un ordre stable. */
export function roomTemplateChunks() {
  const chunks = [];
  for (let x = TEMPLATE_X[0]; x <= TEMPLATE_X[1]; x += 1) {
    for (let z = TEMPLATE_Z[0]; z <= TEMPLATE_Z[1]; z += 1) {
      chunks.push([x, TEMPLATE_Y, z]);
    }
  }
  return chunks;
}

export function createTemplates({ api, config, log }) {
  const say = log || (() => {});
  const rooms = roomTemplateChunks().map((chunk, index) => toTemplate(index, chunk));
  const exit = toTemplate(rooms.length, EXIT_TEMPLATE_CHUNK);

  /** index → { localY, name } du sol, { localY: null } si la colonne est vide. */
  const floors = new Map();

  /**
   * Le sol d'un modèle, en local (0..31), ou `null` tant que sa colonne n'est
   * pas lisible. `null` n'est pas « pas de sol » : le chunk n'est pas envoyé, et
   * la lecture elle-même est la demande d'envoi.
   */
  function floorOf(template) {
    if (floors.has(template.index)) return floors.get(template.index);
    const x = template.src[0] + CHUNK_SIZE / 2;
    const z = template.src[2] + CHUNK_SIZE / 2;
    for (let cell = 0; cell < CHUNK_SIZE; cell += 1) {
      const name = readBlock(api, x, template.src[1] + cell, z);
      if (name === null) return null;
      if (name === "Air" || name === config.baseBlock) continue;
      const floor = { localY: cell, name };
      floors.set(template.index, floor);
      return floor;
    }
    // Colonne entièrement vide : mémorisé pour ne pas la relire 32 fois par sonde.
    floors.set(template.index, { localY: null, name: null });
    return floors.get(template.index);
  }

  /** Le sol est-il lu, et y a-t-il vraiment un bloc à son niveau ? */
  function isReadable(template) {
    const floor = floorOf(template);
    return Boolean(floor && floor.localY !== null);
  }

  /** Une salle au hasard parmi celles du rectangle — stable pour un chunk donné. */
  function forChunk(chunkX, chunkZ) {
    if (rooms.length === 0) return null;
    return rooms[hashOf(`${chunkX}|${chunkZ}`) % rooms.length];
  }

  /** Une lecture au coin du modèle : c'est le test « le chunk est-il envoyé ? ». */
  function sourceLoaded(template) {
    return readBlock(api, template.src[0], template.src[1], template.src[2]) !== null;
  }

  function disable(template) {
    say(`modèle ${template.index} (${template.chunk.join(", ")}) illisible : désactivé`);
  }

  return {
    all: () => rooms,
    roomCount: () => rooms.length,
    forChunk,
    exitTemplate: () => exit,
    floorOf,
    isReadable,
    sourceLoaded,
    disable,
    /** Toutes les sources, pour les demander en avance. */
    warm: () => {
      for (const template of rooms.concat([exit])) {
        readBlock(api, template.src[0], template.src[1], template.src[2]);
      }
    },
  };
}
