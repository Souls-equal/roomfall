import test from "node:test";
import assert from "node:assert/strict";

import { CHUNK_SIZE, DUNGEON, FADE } from "../src/config.js";
import { createFades } from "../src/fade.js";
import { createLevels } from "../src/levels.js";
import { createLoader } from "../src/loader.js";
import { createTemplates } from "../src/templates.js";
import { chunkKey } from "../src/util.js";
import { createFakeWorld } from "./fake-world.mjs";

const BAND_Y = DUNGEON.bandChunkY * CHUNK_SIZE;
const STEP_MS = 50;

function setup() {
  const world = createFakeWorld();
  const templates = createTemplates({ api: world.api, config: DUNGEON, log: () => {} });
  const loader = createLoader({ api: world.api, config: DUNGEON, templates, log: () => {} });
  const fades = createFades({ api: world.api });
  const levels = createLevels({ api: world.api, config: DUNGEON, templates, loader, fades, log: () => {} });
  return { world, templates, loader, fades, levels };
}

/** Fait tourner le monde et le jeu pendant `steps` ticks de 50 ms. */
function run(world, levels, steps) {
  for (let step = 0; step < steps; step += 1) {
    world.advance(1);
    levels.tick(STEP_MS);
  }
}

test("un joueur qui arrive est posé dans une salle construite, dans le ciel", () => {
  const { world, levels } = setup();
  levels.join("p1");

  const level = levels.levels.get("p1");
  assert.ok(level, "un niveau est créé à l'arrivée");
  assert.ok(level.origin.x >= DUNGEON.originChunkMin && level.origin.x <= DUNGEON.originChunkMax);

  run(world, levels, 40);

  const position = world.player();
  assert.ok(position[1] > BAND_Y - 8, "le joueur est dans la bande de génération");
  assert.equal(Math.floor(position[0] / CHUNK_SIZE), level.origin.x);
  assert.equal(Math.floor(position[2] / CHUNK_SIZE), level.origin.z);
  assert.equal(levels.arrivals.has("p1"), false, "l'arrivée est terminée");
  assert.equal(level.planned.get(chunkKey(level.origin.x, level.origin.z)), "decorated");
});

test("marcher sur le portail éteint l'écran, change de niveau, puis le rallume", () => {
  const { world, levels } = setup();
  levels.join("p1");
  run(world, levels, 40);

  const first = levels.levels.get("p1");
  const exitCell = first.cells[first.exitIndex];
  const exitX = first.origin.x + exitCell.x;
  const exitZ = first.origin.z + exitCell.z;

  // Le joueur va jusqu'à la sortie — dans le jeu, il y marche ; ici on l'y pose,
  // au-dessus du sol pour ne pas déclencher le portail en arrivant.
  const floorY = BAND_Y + 1;
  world.setPlayer([exitX * CHUNK_SIZE + 16, floorY + 12, exitZ * CHUNK_SIZE + 16]);
  run(world, levels, 40);
  assert.equal(first.planned.get(chunkKey(exitX, exitZ)), "decorated", "la sortie est construite");
  assert.equal(levels.fades.isFading("p1"), false, "survoler le portail ne change pas d'étage");

  // Les pieds sur la dalle : le fondu doit démarrer.
  world.setPlayer([exitX * CHUNK_SIZE + 16, floorY + 1, exitZ * CHUNK_SIZE + 16]);
  world.advance(1);
  levels.tick(STEP_MS);
  assert.equal(levels.fades.isFading("p1"), true, "le fondu au noir commence");
  const earlyTint = world.lastTint("p1");
  assert.ok(Array.isArray(earlyTint) && earlyTint[3] >= 0, "cameraTint est posé en noir");

  // Jusqu'à l'écran noir : c'est là que le niveau suivant est tiré.
  let steps = 0;
  while (!levels.fades.isBlack("p1") && steps < 40) {
    run(world, levels, 1);
    steps += 1;
  }
  assert.equal(levels.fades.isBlack("p1"), true, "l'écran arrive au noir");
  assert.ok(FADE.outMs / STEP_MS >= steps - 1, "le noir prend le temps configuré");

  run(world, levels, 4);
  const second = levels.levels.get("p1");
  assert.ok(second, "un nouveau niveau existe");
  assert.notEqual(second.seed, first.seed, "le niveau a changé");
  const moved = second.origin.x !== first.origin.x || second.origin.z !== first.origin.z;
  assert.ok(moved, "la nouvelle zone est ailleurs dans le ciel");

  // Et l'écran se rallume une fois la salle d'arrivée construite.
  run(world, levels, 60);
  assert.equal(levels.fades.isFading("p1"), false, "le fondu est terminé");
  assert.equal(world.lastTint("p1"), null, "la teinte est retirée");
});

test("le niveau suivant ne se déclenche pas deux fois pendant le fondu", () => {
  const { world, levels } = setup();
  levels.join("p1");
  run(world, levels, 40);
  const first = levels.levels.get("p1");

  levels.advance("p1");
  const blocked = levels.advance("p1");
  assert.equal(blocked, false, "un second changement est refusé pendant le fondu");

  run(world, levels, 80);
  assert.notEqual(levels.levels.get("p1").seed, first.seed);
  assert.equal(levels.fades.isFading("p1"), false);
});

test("un joueur qui passe sous le sol de sa salle est remis dedans", () => {
  const { world, levels } = setup();
  levels.join("p1");
  run(world, levels, 40);

  const level = levels.levels.get("p1");
  const before = world.player();
  // Nettement sous la marge de tolérance : une vraie chute, pas un saut.
  world.setPlayer([before[0], BAND_Y - DUNGEON.fallMargin - 6, before[2]]);
  world.advance(1);
  levels.tick(STEP_MS);

  const after = world.player();
  assert.ok(after[1] > BAND_Y, "le joueur est remonté au niveau de la salle");
  assert.equal(Math.floor(after[0] / CHUNK_SIZE), Math.floor(before[0] / CHUNK_SIZE));
  assert.equal(levels.levels.get("p1").seed, level.seed, "et sans changer de niveau");
});

test("un départ nettoie tout, sans laisser de teinte", () => {
  const { world, levels } = setup();
  levels.join("p1");
  run(world, levels, 40);
  levels.advance("p1");
  run(world, levels, 5);
  levels.leave("p1");
  assert.equal(levels.levels.has("p1"), false);
  assert.equal(world.lastTint("p1"), null, "la teinte est retirée au départ");
});

test("l'état d'un niveau se lit pour /chunks info", () => {
  const { world, levels } = setup();
  levels.join("p1");
  run(world, levels, 40);
  const state = levels.describe("p1");
  assert.ok(state);
  assert.ok(state.rooms >= DUNGEON.pathMinRooms || state.rooms > 1);
  assert.ok(state.built > 0);
  assert.ok(state.decorated > 0);
  assert.equal(state.budget, DUNGEON.maxTotalChunks);
  assert.ok(state.exit.x !== undefined && state.exit.z !== undefined);
});
