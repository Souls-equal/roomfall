import test from "node:test";
import assert from "node:assert/strict";

import { DUNGEON, ROOM } from "../src/config.js";
import { centredOpening, layoutFor, onPortal, portalRect, roomLevels } from "../src/layout.js";
import { splitRect, volume } from "../src/walls.js";

const FLOOR = 1; // sol du modèle de test : local 1
const CHUNK_X = 10;
const CHUNK_Z = -4;
const BASE_X = CHUNK_X * 32;
const BASE_Z = CHUNK_Z * 32;

function rectsOf(doors, exit = false) {
  return layoutFor({ chunkX: CHUNK_X, chunkZ: CHUNK_Z, floorLocal: FLOOR, doors, exit });
}

test("une ouverture de 4 est exactement centrée sur les deux faces", () => {
  assert.deepEqual(centredOpening(ROOM.minX, ROOM.maxX, 4), [14, 17]);
  assert.deepEqual(centredOpening(ROOM.minZ, ROOM.maxZ, 4), [14, 17]);
});

test("un chunk sans porte rebouche les quatre ouvertures de la salle", () => {
  const rects = rectsOf({});
  assert.equal(rects.length, 4, "un seul pavé par face fermée");
  for (const rect of rects) assert.equal(rect.block, ROOM.wallBlock);
  // Nord : z local 9, x local 14..17, 3 blocs de haut.
  const north = rects.find((rect) => rect.min[2] === BASE_Z + ROOM.minZ && rect.max[2] === BASE_Z + ROOM.minZ);
  assert.deepEqual(north.min, [BASE_X + 14, 2 + 1, BASE_Z + 9].map((value, index) => (index === 1 ? roomLevels(FLOOR).wallBottom : value)));
  assert.equal(volume(north.min, north.max), 4 * ROOM.doorHeight);
});

test("une face ouverte construit un couloir muré sur ses deux côtés", () => {
  const rects = rectsOf({ e: true });
  // Nord, sud et ouest rebouchés, plus deux murs de couloir à l'est.
  assert.equal(rects.length, 3 + 2);
  const east = rects.filter((rect) => rect.min[0] >= BASE_X + ROOM.maxX);
  assert.equal(east.length, 2, "deux murs latéraux");
  for (const rect of east) {
    assert.equal(volume(rect.min, rect.max), 6 * ROOM.wallHeight, "6 blocs de long, 4 de haut");
  }
});

test("un carrefour à quatre portes n'a aucun mur dans la salle", () => {
  const rects = rectsOf({ n: true, s: true, e: true, w: true });
  assert.equal(rects.length, 8, "quatre couloirs, deux murs chacun");
  for (const rect of rects) {
    assert.ok(rect.max[2] < BASE_Z + ROOM.minZ || rect.min[2] > BASE_Z + ROOM.maxZ || rect.max[0] < BASE_X + ROOM.minX || rect.min[0] > BASE_X + ROOM.maxX || rect.min[0] === rect.max[0] || rect.min[2] === rect.max[2], "aucun pavé ne doit traverser la salle");
  }
});

test("la sortie pose un portail de 6×6 au centre du sol", () => {
  const rects = rectsOf({ w: true }, true);
  const portal = rects.find((rect) => rect.block === DUNGEON.portalBlock);
  assert.ok(portal, "la sortie porte un portail");
  assert.equal(volume(portal.min, portal.max), 6 * 6);
  const { floorY } = roomLevels(FLOOR);
  assert.equal(portal.min[1], floorY);
  assert.equal(portal.max[1], floorY);
});

test("aucun pavé ne dépasse la limite de setBlockRect", () => {
  const cases = [{}, { n: true }, { n: true, e: true }, { n: true, s: true, e: true, w: true }];
  for (const doors of cases) {
    for (const rect of rectsOf(doors, true)) {
      assert.ok(volume(rect.min, rect.max) <= 360, "360 blocs par appel au maximum");
      for (const slice of splitRect(rect.min, rect.max, 360)) {
        assert.ok(volume(slice.min, slice.max) <= 360);
      }
    }
  }
});

test("tous les pavés restent dans leur chunk", () => {
  for (const rect of rectsOf({ n: true, s: true, e: true, w: true }, true)) {
    assert.ok(rect.min[0] >= BASE_X && rect.max[0] < BASE_X + 32, "x dans le chunk");
    assert.ok(rect.min[2] >= BASE_Z && rect.max[2] < BASE_Z + 32, "z dans le chunk");
    // Les murs commencent au-dessus du sol ; seul le portail est posé dessus.
    const floorY = roomLevels(FLOOR).floorY;
    assert.ok(rect.min[1] >= floorY, "jamais sous le sol");
    if (rect.block !== DUNGEON.portalBlock) assert.ok(rect.min[1] > floorY, "un mur ne remplace pas le sol");
  }
});

test("un gros pavé est découpé sous la limite", () => {
  const slices = splitRect([0, 0, 0], [19, 3, 31], 360);
  assert.ok(slices.length > 1);
  let total = 0;
  for (const slice of slices) {
    assert.ok(volume(slice.min, slice.max) <= 360);
    total += volume(slice.min, slice.max);
  }
  assert.equal(total, volume([0, 0, 0], [19, 3, 31]));
});

test("le portail se détecte à sa hauteur, pas au-dessus", () => {
  const area = portalRect(CHUNK_X, CHUNK_Z, FLOOR);
  const centre = [(area.min[0] + area.max[0]) / 2, area.min[1] + 2.5, (area.min[2] + area.max[2]) / 2];
  assert.equal(onPortal(centre, CHUNK_X, CHUNK_Z, FLOOR), true);
  const farAbove = [centre[0], area.min[1] + 20, centre[2]];
  assert.equal(onPortal(farAbove, CHUNK_X, CHUNK_Z, FLOOR), false);
  const outside = [area.max[0] + 5, centre[1], centre[2]];
  assert.equal(onPortal(outside, CHUNK_X, CHUNK_Z, FLOOR), false);
});
