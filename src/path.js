/*
 * Le chemin du donjon : une suite de salles qui se touchent, jusqu'à la sortie.
 *
 * Un niveau n'est pas un tapis de salles : c'est un **chemin**. Chaque salle du
 * chemin n'est ouverte que sur ses voisines de chemin ; toutes les autres faces
 * sont murées (voir `layout.js`). Le joueur ne peut donc pas se perdre, et rien
 * ne l'oblige à deviner où aller.
 *
 * Le chemin est tiré par un générateur reproductible : un même `seed` redonne le
 * même chemin, ce qui rend un niveau testable et rejouable.
 */

import { chunkKey, seededRandom } from "./util.js";

export const DIRECTIONS = [
  { id: "n", dx: 0, dz: -1, opposite: "s" },
  { id: "s", dx: 0, dz: 1, opposite: "n" },
  { id: "e", dx: 1, dz: 0, opposite: "w" },
  { id: "w", dx: -1, dz: 0, opposite: "e" },
];

function directionBetween(from, to) {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const found = DIRECTIONS.find((direction) => direction.dx === dx && direction.dz === dz);
  return found ? found.id : null;
}

/**
 * Une marche aléatoire sans repasser deux fois par la même case.
 *
 * La longueur demandée n'est pas garantie : quand les quatre voisines sont déjà
 * prises, le chemin s'arrête plutôt que de se couper. Un niveau plus court est un
 * niveau plus court, pas un chemin cassé.
 */
export function buildPath(seed, roomCount) {
  const rng = seededRandom(seed);
  const cells = [{ x: 0, z: 0 }];
  const visited = new Set([chunkKey(0, 0)]);

  while (cells.length < roomCount) {
    const last = cells[cells.length - 1];
    const free = [];
    for (const direction of DIRECTIONS) {
      const x = last.x + direction.dx;
      const z = last.z + direction.dz;
      if (visited.has(chunkKey(x, z))) continue;
      free.push({ x, z });
    }
    if (free.length === 0) break;
    const next = free[Math.floor(rng() * free.length)];
    cells.push(next);
    visited.add(chunkKey(next.x, next.z));
  }

  const path = new Map();
  const rich = [];
  for (let index = 0; index < cells.length; index += 1) {
    const cell = {
      index,
      x: cells[index].x,
      z: cells[index].z,
      // Les faces ouvertes de cette salle : une par voisine sur le chemin.
      doors: { n: false, s: false, e: false, w: false },
      exit: index === cells.length - 1,
      entrance: index === 0,
    };
    path.set(chunkKey(cells[index].x, cells[index].z), cell);
    rich.push(cell);
  }

  for (let index = 0; index < cells.length; index += 1) {
    const cell = rich[index];
    for (const neighbour of [index - 1, index + 1]) {
      if (neighbour < 0 || neighbour >= cells.length) continue;
      const door = directionBetween(cells[index], cells[neighbour]);
      if (door) cell.doors[door] = true;
    }
  }

  // `cells` et `path` portent les MÊMES objets : une case du chemin est la même
  // chose, qu'on la prenne par son index ou par sa coordonnée.
  return { cells: rich, path, exitIndex: rich.length - 1 };
}

/** La case du chemin à une position de chunk du monde, ou `null`. */
export function pathCellAt(level, chunkX, chunkZ) {
  if (!level || !level.path) return null;
  return level.path.get(chunkKey(chunkX - level.origin.x, chunkZ - level.origin.z)) || null;
}

/** Les chunks du chemin, en coordonnées du monde. */
export function pathChunks(level) {
  return level.cells.map((cell) => ({
    ...cell,
    worldX: level.origin.x + cell.x,
    worldZ: level.origin.z + cell.z,
  }));
}
