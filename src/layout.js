/*
 * Ce qui se dessine dans un chunk de salle après sa copie : les murs qui ferment
 * les couloirs inutiles, et le portail de sortie.
 *
 * Une salle est un rectangle (x 6..25, z 9..22) dans un chunk de 32×32, entouré
 * d'un anneau de couloirs. La salle a quatre portes, une par face, larges de
 * 4 blocs et centrées.
 *
 * Pour que le donjon soit un **chemin** et pas un labyrinthe :
 *
 *   - une face ouverte sur le chemin garde sa porte, et un couloir de 4 blocs de
 *     large est bâti entre la porte et le bord du chunk, muré sur ses deux côtés ;
 *   - une face fermée voit sa porte **rebouchée**.
 *
 * Résultat : l'anneau de couloirs autour de la salle n'est plus traversable, donc
 * on ne peut aller que là où le chemin va. Rien d'autre n'est touché.
 *
 * Tous les rectangles sont exprimés en blocs du monde, prêts pour `setBlockRect`.
 */

import { CHUNK_SIZE, DUNGEON, ROOM } from "./config.js";

/** Les `width` cellules centrées entre `min` et `max` : 4 dans 6..25 → 14..17. */
export function centredOpening(min, max, width) {
  if (width <= 0) return null;
  const start = min + Math.round((max - min + 1 - width) / 2);
  return [start, start + width - 1];
}

/** Le sol et les hauteurs utiles d'une salle, en blocs du monde. */
export function roomLevels(floorLocal) {
  const floorY = DUNGEON.bandChunkY * CHUNK_SIZE + floorLocal;
  const wallBottom = floorY + 1;
  const wallTop = wallBottom + ROOM.wallHeight - 1;
  const doorTop = Math.min(wallBottom + ROOM.doorHeight - 1, wallTop);
  return { floorY, wallBottom, wallTop, doorTop };
}

function rect(x1, y1, z1, x2, y2, z2, block) {
  return {
    min: [Math.min(x1, x2), Math.min(y1, y2), Math.min(z1, z2)],
    max: [Math.max(x1, x2), Math.max(y1, y2), Math.max(z1, z2)],
    block,
  };
}

/**
 * Les rectangles à écrire dans un chunk de salle.
 *
 * `doors` dit quelles faces restent ouvertes ; `exit` ajoute le portail au sol.
 * Un chunk sans aucune porte (chemin d'une seule salle) est entièrement fermé.
 */
export function layoutFor({ chunkX, chunkZ, floorLocal, doors = {}, exit = false }) {
  const baseX = chunkX * CHUNK_SIZE;
  const baseZ = chunkZ * CHUNK_SIZE;
  const { wallBottom, wallTop } = roomLevels(floorLocal);
  const wall = ROOM.wallBlock;
  const rects = [];

  const openingX = centredOpening(ROOM.minX, ROOM.maxX, ROOM.doorWidth); // 14..17
  const openingZ = centredOpening(ROOM.minZ, ROOM.maxZ, ROOM.doorWidth); // 14..17
  const [doorX1, doorX2] = openingX;
  const [doorZ1, doorZ2] = openingZ;

  // --- Les portes fermées : le couloir ENTIER est bouché ---
  // Pas seulement le trou de la porte : tout le couloir, du passage jusqu'au
  // bord du chunk, sur toute la hauteur des murs. Boucher la seule porte laisse
  // un cul-de-sac de neuf blocs de profondeur, où l'on se glisse et où l'on voit
  // le vide du chunk voisin ; le pavé va donc d'un bout à l'autre du couloir, et
  // il est plein — la porte comprise.
  if (!doors.n) rects.push(rect(baseX + doorX1, wallBottom, baseZ, baseX + doorX2, wallTop, baseZ + ROOM.minZ, wall));
  if (!doors.s) rects.push(rect(baseX + doorX1, wallBottom, baseZ + ROOM.maxZ, baseX + doorX2, wallTop, baseZ + CHUNK_SIZE - 1, wall));
  if (!doors.w) rects.push(rect(baseX, wallBottom, baseZ + doorZ1, baseX + ROOM.minX, wallTop, baseZ + doorZ2, wall));
  if (!doors.e) rects.push(rect(baseX + ROOM.maxX, wallBottom, baseZ + doorZ1, baseX + CHUNK_SIZE - 1, wallTop, baseZ + doorZ2, wall));

  // --- Les couloirs : deux murs latéraux, de la porte au bord du chunk ---
  // La porte est déjà un trou dans le mur de la salle ; ce sont les côtés du
  // couloir qui empêchent de sortir de l'anneau et de rejoindre un chunk vide.
  const leftX = baseX + doorX1 - 1;
  const rightX = baseX + doorX2 + 1;
  const leftZ = baseZ + doorZ1 - 1;
  const rightZ = baseZ + doorZ2 + 1;

  if (doors.n) {
    rects.push(rect(leftX, wallBottom, baseZ, leftX, wallTop, baseZ + ROOM.minZ - 1, wall));
    rects.push(rect(rightX, wallBottom, baseZ, rightX, wallTop, baseZ + ROOM.minZ - 1, wall));
  }
  if (doors.s) {
    rects.push(rect(leftX, wallBottom, baseZ + ROOM.maxZ + 1, leftX, wallTop, baseZ + CHUNK_SIZE - 1, wall));
    rects.push(rect(rightX, wallBottom, baseZ + ROOM.maxZ + 1, rightX, wallTop, baseZ + CHUNK_SIZE - 1, wall));
  }
  if (doors.w) {
    rects.push(rect(baseX, wallBottom, leftZ, baseX + ROOM.minX - 1, wallTop, leftZ, wall));
    rects.push(rect(baseX, wallBottom, rightZ, baseX + ROOM.minX - 1, wallTop, rightZ, wall));
  }
  if (doors.e) {
    rects.push(rect(baseX + ROOM.maxX + 1, wallBottom, leftZ, baseX + CHUNK_SIZE - 1, wallTop, leftZ, wall));
    rects.push(rect(baseX + ROOM.maxX + 1, wallBottom, rightZ, baseX + CHUNK_SIZE - 1, wallTop, rightZ, wall));
  }

  // --- La sortie : un carré de portail au sol, au centre de la salle ---
  if (exit) {
    const half = DUNGEON.portalHalfSize;
    const centreX = baseX + Math.round((ROOM.minX + ROOM.maxX) / 2);
    const centreZ = baseZ + Math.round((ROOM.minZ + ROOM.maxZ) / 2);
    const { floorY } = roomLevels(floorLocal);
    rects.push(rect(centreX - half, floorY, centreZ - half, centreX + half - 1, floorY, centreZ + half - 1, DUNGEON.portalBlock));
  }

  return rects;
}

/** Le rectangle du portail d'une salle de sortie, en blocs du monde. */
export function portalRect(chunkX, chunkZ, floorLocal) {
  const half = DUNGEON.portalHalfSize;
  const { floorY } = roomLevels(floorLocal);
  const centreX = chunkX * CHUNK_SIZE + Math.round((ROOM.minX + ROOM.maxX) / 2);
  const centreZ = chunkZ * CHUNK_SIZE + Math.round((ROOM.minZ + ROOM.maxZ) / 2);
  return {
    min: [centreX - half, floorY, centreZ - half],
    max: [centreX + half - 1, floorY, centreZ + half - 1],
  };
}

/** Le joueur est-il sur le portail de cette salle ? */
export function onPortal(position, chunkX, chunkZ, floorLocal) {
  const area = portalRect(chunkX, chunkZ, floorLocal);
  // Horizontalement : le carré du portail, une position sur l'arête comptant
  // pour la dalle (les coordonnées sont des pieds, pas un centre de bloc).
  const insideX = position[0] >= area.min[0] && position[0] <= area.max[0] + 1;
  const insideZ = position[2] >= area.min[2] && position[2] <= area.max[2] + 1;
  // Verticalement : les pieds sur la dalle (floorY + 1), avec la tolérance d'un
  // saut. Voler au-dessus du portail ne doit pas changer d'étage.
  const standing = position[1] > area.min[1] && position[1] <= area.min[1] + DUNGEON.portalStandMargin;
  return insideX && insideZ && standing;
}
