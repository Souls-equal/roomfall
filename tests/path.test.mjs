import test from "node:test";
import assert from "node:assert/strict";

import { buildPath, DIRECTIONS, pathCellAt, pathChunks } from "../src/path.js";
import { chunkKey } from "../src/util.js";

test("le chemin est reproductible", () => {
  const a = buildPath(1234, 8);
  const b = buildPath(1234, 8);
  assert.deepEqual(a.cells, b.cells);
  const c = buildPath(4321, 8);
  assert.notDeepEqual(a.cells, c.cells);
});

test("le chemin ne repasse jamais par une case", () => {
  for (let seed = 1; seed <= 50; seed += 1) {
    const path = buildPath(seed, 10);
    const seen = new Set();
    for (const cell of path.cells) {
      const key = chunkKey(cell.x, cell.z);
      assert.equal(seen.has(key), false, `case revue : ${key} (seed ${seed})`);
      seen.add(key);
    }
  }
});

test("chaque pas du chemin est un pas de chunk, et les portes sont symétriques", () => {
  const path = buildPath(99, 8);
  for (let index = 1; index < path.cells.length; index += 1) {
    const previous = path.cells[index - 1];
    const current = path.cells[index];
    const distance = Math.abs(current.x - previous.x) + Math.abs(current.z - previous.z);
    assert.equal(distance, 1, "deux salles voisines doivent se toucher");
  }

  for (const [key, cell] of path.path) {
    for (const direction of DIRECTIONS) {
      if (!cell.doors[direction.id]) continue;
      const neighbour = path.path.get(chunkKey(cell.x + direction.dx, cell.z + direction.dz));
      assert.ok(neighbour, `une porte ${direction.id} mène hors du chemin`);
      assert.equal(
        neighbour.doors[direction.opposite],
        true,
        `porte ${direction.id} non réciproque en ${key}`,
      );
    }
  }
});

test("la première salle a une seule porte et la sortie n'est pas l'entrée", () => {
  const path = buildPath(7, 6);
  const first = path.path.get(chunkKey(path.cells[0].x, path.cells[0].z));
  const doors = Object.values(first.doors).filter(Boolean).length;
  assert.equal(doors, 1, "l'entrée ne doit pas être un carrefour");
  assert.equal(first.exit, false);

  const last = path.cells[path.cells.length - 1];
  assert.equal(path.path.get(chunkKey(last.x, last.z)).exit, true);
  assert.equal(path.exitIndex, path.cells.length - 1);
});

test("un chemin plus court que demandé s'arrête au lieu de casser", () => {
  // Une marche sans retour ne peut pas dépasser ce que la grille permet ; on
  // vérifie au moins qu'une longueur atteinte reste un chemin valide.
  const path = buildPath(3, 200);
  assert.ok(path.cells.length > 1);
  assert.ok(path.cells.length <= 200);
});

test("la case du chemin se trouve par coordonnées du monde", () => {
  const path = buildPath(11, 5);
  const level = { origin: { x: 1000, z: -2000 }, cells: path.cells, path: path.path };
  const cell = pathCellAt(level, 1000 + path.cells[1].x, -2000 + path.cells[1].z);
  assert.ok(cell);
  assert.equal(cell.index, 1);
  assert.equal(pathCellAt(level, 999, -2000), null);
  assert.equal(pathChunks(level)[1].worldX, 1000 + path.cells[1].x);
});
