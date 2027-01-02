/*
 * La géométrie des salles modèles : ce qu'il faut écrire dans un chunk pour en
 * faire une salle complète.
 *
 * Pur : aucune lecture, aucune écriture, aucun état. C'est ce que l'outil
 * (`templateBuilder.js`) exécute, et ce que les tests vérifient sans monde.
 *
 * Un modèle, c'est donc : un socle de Bedrock, un sol par-dessus, et les quatre
 * murs de la salle troués de leurs quatre portes. Le générateur n'écrit jamais
 * ces murs : il les copie, puis bouche les portes qui ne mènent nulle part.
 */

import { CHUNK_SIZE, DUNGEON, ROOM, TEMPLATE } from "./config.js";
import { centredOpening } from "./layout.js";
import { splitRect, volume } from "./walls.js";

function rect(x1, y1, z1, x2, y2, z2, block) {
  return {
    min: [Math.min(x1, x2), Math.min(y1, y2), Math.min(z1, z2)],
    max: [Math.max(x1, x2), Math.max(y1, y2), Math.max(z1, z2)],
    block,
  };
}

/**
 * Le plan d'un chunk de salle : une liste de pavés, du sol vers le haut.
 *
 * Aucun état, aucune lecture : c'est de la géométrie pure, donc ça se teste sans
 * monde (voir `tests/templateBuilder.test.mjs`).
 */
export function planChunk(chunk) {
  const baseX = chunk[0] * CHUNK_SIZE;
  const baseY = chunk[1] * CHUNK_SIZE;
  const baseZ = chunk[2] * CHUNK_SIZE;

  const floorY = baseY + TEMPLATE.floorLocal;
  const wallBottom = floorY + 1;
  const wallTop = wallBottom + ROOM.wallHeight - 1;
  const doorTop = Math.min(wallBottom + ROOM.doorHeight - 1, wallTop);

  const wall = ROOM.wallBlock;
  const [doorX1, doorX2] = centredOpening(ROOM.minX, ROOM.maxX, ROOM.doorWidth);
  const [doorZ1, doorZ2] = centredOpening(ROOM.minZ, ROOM.maxZ, ROOM.doorWidth);

  const lastX = baseX + CHUNK_SIZE - 1;
  const lastZ = baseZ + CHUNK_SIZE - 1;

  const plan = [];

  // --- Le socle et le sol, sur tout le chunk ---
  // Tout le chunk, pas seulement la salle : les couloirs qui partent des portes
  // vont jusqu'au bord, et il faut pouvoir y marcher.
  plan.push(rect(baseX, baseY, baseZ, lastX, baseY, lastZ, DUNGEON.baseBlock));
  plan.push(rect(baseX, floorY, baseZ, lastX, floorY, lastZ, TEMPLATE.floorBlock));

  // --- L'anneau de murs, effacé avant d'être redessiné ---
  // Relancer l'outil ne doit pas superposer deux salles : un mur plus court, ou
  // une porte déplacée, laisserait sinon des blocs fantômes.
  plan.push(rect(baseX + ROOM.minX, wallBottom, baseZ + ROOM.minZ, baseX + ROOM.maxX, wallTop, baseZ + ROOM.minZ, "Air"));
  plan.push(rect(baseX + ROOM.minX, wallBottom, baseZ + ROOM.maxZ, baseX + ROOM.maxX, wallTop, baseZ + ROOM.maxZ, "Air"));
  plan.push(rect(baseX + ROOM.minX, wallBottom, baseZ + ROOM.minZ, baseX + ROOM.minX, wallTop, baseZ + ROOM.maxZ, "Air"));
  plan.push(rect(baseX + ROOM.maxX, wallBottom, baseZ + ROOM.minZ, baseX + ROOM.maxX, wallTop, baseZ + ROOM.maxZ, "Air"));

  // --- Les quatre murs, avec leurs portes ---
  // Une face = deux trumeaux, plus le linteau au-dessus de la porte. La porte
  // elle-même (4 de large, 3 de haut) reste vide : c'est le générateur qui la
  // bouche quand elle ne mène nulle part.
  function face(along, fixed, door1, door2, from, to, block) {
    // `along` = "x" ou "z" ; `fixed` = la coordonnée de la face.
    const push = (a1, a2, y1, y2) => {
      if (a2 < a1 || y2 < y1) return;
      plan.push(along === "x"
        ? rect(baseX + a1, y1, baseZ + fixed, baseX + a2, y2, baseZ + fixed, block)
        : rect(baseX + fixed, y1, baseZ + a1, baseX + fixed, y2, baseZ + a2, block));
    };
    push(from, door1 - 1, wallBottom, wallTop);
    push(door2 + 1, to, wallBottom, wallTop);
    push(door1, door2, doorTop + 1, wallTop);
  }

  face("x", ROOM.minZ, doorX1, doorX2, ROOM.minX, ROOM.maxX, wall); // nord
  face("x", ROOM.maxZ, doorX1, doorX2, ROOM.minX, ROOM.maxX, wall); // sud
  face("z", ROOM.minX, doorZ1, doorZ2, ROOM.minZ, ROOM.maxZ, wall); // ouest
  face("z", ROOM.maxX, doorZ1, doorZ2, ROOM.minZ, ROOM.maxZ, wall); // est

  return plan;
}

/** Le plan découpé en écritures acceptables : 360 blocs au plus chacune. */
export function slicesFor(chunk) {
  const slices = [];
  for (const rect_ of planChunk(chunk)) {
    for (const slice of splitRect(rect_.min, rect_.max, DUNGEON.maxBlocksPerCall)) {
      slices.push({ min: slice.min, max: slice.max, block: rect_.block, size: volume(slice.min, slice.max) });
    }
  }
  return slices;
}
