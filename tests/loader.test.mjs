import test from "node:test";
import assert from "node:assert/strict";

import { DUNGEON, ROOM } from "../src/config.js";
import { createLoader } from "../src/loader.js";
import { buildPath } from "../src/path.js";
import { createTemplates } from "../src/templates.js";
import { chunkKey } from "../src/util.js";
import { createFakeWorld } from "./fake-world.mjs";

const BAND_Y = DUNGEON.bandChunkY * 32;

/** Un niveau de test : un chemin fixé, une origine choisie, un état vierge. */
function makeLevel(origin, seed = 4242, rooms = 6) {
  const path = buildPath(seed, rooms);
  return {
    seed,
    origin,
    cells: path.cells,
    path: path.path,
    exitIndex: path.exitIndex,
    tick: 0,
    planned: new Map(),
    items: new Map(),
    ready: new Map(),
    placingSince: new Map(),
    queue: [],
    built: new Set(),
    decorated: new Set(),
    disabled: new Set(),
    templateAttempts: new Map(),
    failures: 0,
    wallCalls: 0,
    capped: false,
    copyUnavailable: false,
  };
}

function setup() {
  const world = createFakeWorld();
  const templates = createTemplates({ api: world.api, config: DUNGEON, log: () => {} });
  const loader = createLoader({ api: world.api, config: DUNGEON, templates, log: () => {} });
  return { world, templates, loader };
}

test("seuls les chunks du chemin sont construits", () => {
  const { world, loader } = setup();
  const level = makeLevel({ x: 500, z: -300 }, 11, 6);
  const start = level.cells[0];

  for (let step = 0; step < 60; step += 1) {
    world.advance(1);
    loader.tick(level, level.origin.x + start.x, level.origin.z + start.z);
  }

  assert.ok(level.built.size > 0, "au moins la salle de départ est posée");
  const copies = world.events.copies.filter((copy) => copy.done);
  assert.ok(copies.length > 0);
  for (const copy of copies) {
    const chunkX = copy.to[0] / 32;
    const chunkZ = copy.to[2] / 32;
    const inPath = level.path.has(chunkKey(chunkX - level.origin.x, chunkZ - level.origin.z));
    assert.ok(inPath, `copie hors du chemin : ${chunkX}, ${chunkZ}`);
  }
});

test("chaque salle copiée est relue, puis meublée, dans cet ordre", () => {
  const { world, loader } = setup();
  const level = makeLevel({ x: -1200, z: 800 }, 5, 6);
  const startKey = chunkKey(level.origin.x + level.cells[0].x, level.origin.z + level.cells[0].z);

  let sawPlacedWithoutDecor = false;
  for (let step = 0; step < 40; step += 1) {
    world.advance(1);
    loader.tick(level, level.origin.x, level.origin.z);
    const state = level.planned.get(startKey);
    if (state === "placed") sawPlacedWithoutDecor = true;
    if (state === "decorated") break;
  }

  assert.equal(level.planned.get(startKey), "decorated");
  assert.ok(sawPlacedWithoutDecor, "la salle est confirmée avant d'être meublée");
  assert.ok(level.built.has(startKey));
  assert.ok(level.decorated.has(startKey));
});

test("les murs ferment les faces qui ne sont pas sur le chemin", () => {
  const { world, loader } = setup();
  const level = makeLevel({ x: 100, z: 100 }, 77, 6);
  const originX = level.origin.x;
  const originZ = level.origin.z;
  const startCell = level.cells[0];

  for (let step = 0; step < 80 && level.planned.get(chunkKey(originX, originZ)) !== "decorated"; step += 1) {
    world.advance(1);
    loader.tick(level, originX, originZ);
  }

  const baseX = originX * 32;
  const baseZ = originZ * 32;
  const wallY = BAND_Y + 1 + 1; // sol local 1 (Bedrock en 0), puis 1 bloc
  const door = { x: [14, 15, 16, 17], z: [14, 15, 16, 17] };
  const faces = {
    n: { position: [baseX + door.x[0], wallY, baseZ + ROOM.minZ], open: startCell.doors.n },
    s: { position: [baseX + door.x[0], wallY, baseZ + ROOM.maxZ], open: startCell.doors.s },
    w: { position: [baseX + ROOM.minX, wallY, baseZ + door.z[0]], open: startCell.doors.w },
    e: { position: [baseX + ROOM.maxX, wallY, baseZ + door.z[0]], open: startCell.doors.e },
  };

  for (const [face, info] of Object.entries(faces)) {
    const block = world.blockAt(...info.position);
    if (info.open) assert.notEqual(block, ROOM.wallBlock, `porte ${face} ouverte mais murée`);
    else assert.equal(block, ROOM.wallBlock, `porte ${face} fermée mais pas murée`);
  }

  // Et le couloir est bouché jusqu'au bord du chunk, pas seulement à la porte.
  const edge = {
    n: [baseX + 14, wallY, baseZ],
    s: [baseX + 14, wallY, baseZ + 31],
    w: [baseX, wallY, baseZ + 14],
    e: [baseX + 31, wallY, baseZ + 14],
  };
  for (const [face, position] of Object.entries(edge)) {
    const block = world.blockAt(...position);
    if (faces[face].open) assert.notEqual(block, ROOM.wallBlock, `couloir ${face} ouvert mais bouché au bord`);
    else assert.equal(block, ROOM.wallBlock, `couloir ${face} fermé mais ouvert au bord du chunk`);
  }
});

test("un chunk de sortie reçoit son portail au sol", () => {
  const { world, loader } = setup();
  const level = makeLevel({ x: 2000, z: 2000 }, 999, 4);
  const exitCell = level.cells[level.exitIndex];
  const exitX = level.origin.x + exitCell.x;
  const exitZ = level.origin.z + exitCell.z;

  // On marche le long du chemin pour que la sortie entre dans l'anneau.
  for (const cell of level.cells) {
    const chunkX = level.origin.x + cell.x;
    const chunkZ = level.origin.z + cell.z;
    world.setPlayer([chunkX * 32 + 16, BAND_Y + 3, chunkZ * 32 + 16]);
    for (let step = 0; step < 12; step += 1) {
      world.advance(1);
      loader.tick(level, chunkX, chunkZ);
    }
  }

  assert.equal(level.planned.get(chunkKey(exitX, exitZ)), "decorated", "la sortie est meublée");
  const centreX = exitX * 32 + 16;
  const centreZ = exitZ * 32 + 16;
  assert.equal(world.blockAt(centreX, BAND_Y + 1, centreZ), DUNGEON.portalBlock, "portail au sol de la sortie");
});

test("le budget de chunks arrête la génération", () => {
  const { world, loader } = setup();
  const level = makeLevel({ x: -3000, z: 3000 }, 21, 10);
  const start = level.cells[0];
  // Le chemin fait moins que le budget : on force la limite pour voir l'arrêt.
  level.built = new Set(Array.from({ length: DUNGEON.maxTotalChunks }, (_, index) => `fake|${index}`));

  for (let step = 0; step < 40; step += 1) {
    world.advance(1);
    loader.tick(level, level.origin.x + start.x, level.origin.z + start.z);
  }

  assert.equal(level.capped, true);
  assert.equal(level.queue.length, 0);
  assert.equal(world.events.copies.filter((copy) => copy.done).length, 0);
});

test("un modèle illisible est désactivé, pas réessayé sans fin", () => {
  const world = createFakeWorld({ roomFloors: false });
  const templates = createTemplates({ api: world.api, config: DUNGEON, log: () => {} });
  const loader = createLoader({ api: world.api, config: DUNGEON, templates, log: () => {} });
  const level = makeLevel({ x: 10, z: 10 }, 2, 6);

  for (let step = 0; step < 120; step += 1) {
    world.advance(1);
    loader.tick(level, level.origin.x, level.origin.z);
  }

  assert.ok(level.disabled.size > 0, "le modèle est désactivé");
  assert.equal(world.events.copies.filter((copy) => copy.done).length, 0);
});

test("aucun appel setBlockRect ne dépasse la limite de l'API", () => {
  const { world, loader } = setup();
  const level = makeLevel({ x: -500, z: 500 }, 31, 8);

  for (const cell of level.cells) {
    const chunkX = level.origin.x + cell.x;
    const chunkZ = level.origin.z + cell.z;
    for (let step = 0; step < 12; step += 1) {
      world.advance(1);
      loader.tick(level, chunkX, chunkZ);
    }
  }

  assert.ok(world.events.rects.length > 0, "des murs ont été écrits");
  for (const rect of world.events.rects) {
    assert.ok(rect.volume <= 360, `pavé de ${rect.volume} blocs`);
  }
});
