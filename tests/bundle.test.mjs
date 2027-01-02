import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import vm from "node:vm";

import { CHUNK_SIZE, DUNGEON, ROOM } from "../src/config.js";
import { createFakeWorld } from "./fake-world.mjs";

const BAND_Y = DUNGEON.bandChunkY * CHUNK_SIZE;

/**
 * Le fichier livré, tel que Bloxd l'exécute : un script global, sans import.
 * Les tests des modules vérifient la logique ; celui-ci vérifie la livraison —
 * que le bundle se charge, que `tick` existe, et que le jeu tourne avec une API
 * qui n'expose que les fonctions documentées.
 */
/** L'état du niveau, tel que `/chunks info` le raconte au joueur. */
function levelInfo(world, bundle) {
  world.events.messages.length = 0;
  assert.equal(bundle.run('playerCommand("p1", "/chunks info")'), true, "la commande est prise en charge");
  const text = world.events.messages.join("\n");
  const seed = /Niveau (-?\d+)/.exec(text);
  const origin = /origine (-?\d+), (-?\d+)/.exec(text);
  return {
    text,
    seed: seed ? Number(seed[1]) : null,
    origin: origin ? [Number(origin[1]), Number(origin[2])] : null,
  };
}

function loadWorldCode(world) {
  const context = vm.createContext({
    api: world.api,
    console: { log: () => {}, warn: () => {}, error: () => {} },
  });
  const code = readFileSync(new URL("../world-code/worldCode.js", import.meta.url), "utf8");
  vm.runInContext(code, context, { filename: "worldCode.js" });
  return {
    run: (expression) => vm.runInContext(expression, context),
    context,
  };
}

test("le bundle se charge et déclare les callbacks Bloxd", () => {
  execFileSync(process.execPath, ["tools/build-world-code.mjs"], { cwd: new URL("..", import.meta.url) });
  const world = createFakeWorld();
  const bundle = loadWorldCode(world);

  for (const name of ["tick", "playerCommand", "onPlayerJoin", "onPlayerLeave", "onBlockStandStop"]) {
    assert.equal(bundle.run(`typeof ${name}`), "function", `${name} manquant dans le bundle`);
  }
  // Aucun import ne doit subsister : Bloxd ne résout pas les modules.
  const code = readFileSync(new URL("../world-code/worldCode.js", import.meta.url), "utf8");
  assert.equal(/(^|\n)\s*(import|export)\s/.test(code), false, "le fichier livré est un script, pas un module");
});

test("un joueur qui arrive reçoit une salle bâtie dans le ciel", () => {
  const world = createFakeWorld();
  const bundle = loadWorldCode(world);

  bundle.run('onPlayerJoin("p1")');
  const spawn = world.player();
  assert.ok(spawn[1] > BAND_Y - 8, "le joueur est dans la bande de génération");

  for (let step = 0; step < 60; step += 1) {
    world.advance(1);
    bundle.run("tick(50)");
  }

  const position = world.player();
  const chunkX = Math.floor(position[0] / CHUNK_SIZE);
  const chunkZ = Math.floor(position[2] / CHUNK_SIZE);

  // Le sol de la salle, puis un mur : la salle existe vraiment.
  const blocks = [];
  for (let y = Math.floor(position[1]) - 4; y <= Math.floor(position[1]); y += 1) {
    blocks.push(world.blockAt(Math.floor(position[0]), y, Math.floor(position[2])));
  }
  assert.ok(blocks.some((block) => block !== "Air"), `aucun sol sous le joueur (${blocks.join(", ")})`);
  // Les quatre coins de la salle sont toujves bâtis : une porte fait 4 blocs au
  // centre d'une face, elle ne peut jamais atteindre un coin.
  const { minX, maxX, minZ, maxZ } = ROOM;
  const corners = [];
  for (const x of [minX, maxX]) {
    for (const z of [minZ, maxZ]) {
      for (let y = BAND_Y + 1; y <= BAND_Y + 6; y += 1) {
        const block = world.blockAt(chunkX * CHUNK_SIZE + x, y, chunkZ * CHUNK_SIZE + z);
        if (block === "Darkstone Bricks") corners.push([x, z]);
      }
    }
  }
  assert.ok(world.events.copies.some((copy) => copy.done), "aucun chunk copié");
  assert.ok(world.events.rects.length > 0, "aucun mur écrit");
  for (const rect of world.events.rects) assert.ok(rect.volume <= 360, `pavé de ${rect.volume} blocs`);
  assert.equal(new Set(corners.map((corner) => corner.join(","))).size, 4,
    `les quatre coins de la salle ne sont pas murés : ${JSON.stringify([...new Set(corners.map((corner) => corner.join(",")))])}`);
});

test("le portail de la sortie fait passer au niveau suivant, écran noir", () => {
  const world = createFakeWorld();
  const bundle = loadWorldCode(world);
  bundle.run('onPlayerJoin("p1")');
  for (let step = 0; step < 40; step += 1) {
    world.advance(1);
    bundle.run("tick(50)");
  }

  // `/chunks` change d'étage : même chemin que le portail, sans avoir à marcher.
  const first = levelInfo(world, bundle);
  assert.ok(first.seed !== null, `/chunks info ne dit rien : ${first.text}`);
  assert.ok(/Chunks : \d+ posé/.test(first.text), "l'état des chunks est rapporté");
  assert.equal(bundle.run('playerCommand("p1", "/chunks")'), true, "la commande est prise en charge");

  let sawTint = false;
  for (let step = 0; step < 60; step += 1) {
    world.advance(1);
    bundle.run("tick(50)");
    const tint = world.lastTint("p1");
    if (Array.isArray(tint) && tint[3] > 0) sawTint = true;
  }
  assert.equal(sawTint, true, "l'écran s'éteint pendant le changement");

  const second = levelInfo(world, bundle);
  assert.notEqual(second.seed, first.seed, "le niveau a changé");
  assert.notDeepEqual(second.origin, first.origin, "la nouvelle zone est ailleurs");
  assert.equal(world.lastTint("p1"), null, "l'écran se rallume");
});
