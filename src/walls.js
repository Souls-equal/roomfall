/*
 * L'écriture de blocs, bornée par ce que l'API accepte.
 *
 * `api.setBlockRect([x,y,z], [x,y,z], bloc)` pose un pavé plein, mais **360 blocs
 * au maximum par appel** : au-delà, l'appel est perdu ou tronqué sans erreur. Un
 * pavé plus gros est donc découpé ici, en tranches qui tiennent sous cette limite.
 *
 * Rien d'autre dans le jeu n'écrit de bloc : le générateur copie des chunks, et
 * les murs d'un chunk sont ces quelques pavés-là.
 */

import { DUNGEON } from "./config.js";

export const MAX_BLOCKS_PER_CALL = DUNGEON.maxBlocksPerCall;

/** Le volume d'un pavé, bornes incluses. */
export function volume(min, max) {
  return (max[0] - min[0] + 1) * (max[1] - min[1] + 1) * (max[2] - min[2] + 1);
}

/**
 * Découpe un pavé en tranches qui tiennent chacune sous `limit` blocs.
 *
 * La coupe se fait sur l'axe Z, puis sur Y si une seule tranche dépasse encore :
 * les pavés de ce jeu sont des murs, donc très plats sur un axe au moins.
 */
export function splitRect(min, max, limit = MAX_BLOCKS_PER_CALL) {
  if (volume(min, max) <= limit) return [{ min: [...min], max: [...max] }];

  const slices = [];
  const width = max[0] - min[0] + 1;
  const height = max[1] - min[1] + 1;
  let perSlice = Math.max(1, Math.floor(limit / (width * height)));
  let z = min[2];
  while (z <= max[2]) {
    const zEnd = Math.min(max[2], z + perSlice - 1);
    const slice = { min: [min[0], min[1], z], max: [max[0], max[1], zEnd] };
    if (volume(slice.min, slice.max) <= limit) {
      slices.push(slice);
    } else {
      // Trop épais sur Y aussi : on redescend d'un cran sur les deux axes.
      const perRow = Math.max(1, Math.floor(limit / width));
      let y = min[1];
      while (y <= max[1]) {
        const yEnd = Math.min(max[1], y + perRow - 1);
        slices.push({ min: [min[0], y, z], max: [max[0], yEnd, zEnd] });
        y = yEnd + 1;
      }
    }
    z = zEnd + 1;
  }
  return slices;
}

/** Écrit un pavé, en autant d'appels que la limite l'exige. */
export function fillRect(api, min, max, block, limit = MAX_BLOCKS_PER_CALL) {
  let calls = 0;
  for (const slice of splitRect(min, max, limit)) {
    api.setBlockRect(slice.min, slice.max, block);
    calls += 1;
  }
  return calls;
}

/** Écrit une liste de rectangles ; renvoie le nombre d'appels faits. */
export function applyRects(api, rects, limit = MAX_BLOCKS_PER_CALL) {
  let calls = 0;
  for (const rect of rects) calls += fillRect(api, rect.min, rect.max, rect.block, limit);
  return calls;
}
