import test from "node:test";
import assert from "node:assert/strict";

import { CHUNK_SIZE, DUNGEON, ROOM, TEMPLATE } from "../src/config.js";
import { centredOpening } from "../src/layout.js";
import { planChunk, slicesFor } from "../src/templatePlan.js";
import { roomTemplateChunks } from "../src/templates.js";
import { volume } from "../src/walls.js";
import { loadWorldCode } from "./build.mjs";
import { createFakeWorld } from "./fake-world.mjs";

const CHUNKS = roomTemplateChunks();
const FLOOR = TEMPLATE.floorLocal;
// Les hauteurs LOCALES du modèle : le modèle vit dans l'étage 0, donc son sol est
// en y 1 et ses murs en y 2..5. `roomLevels()` donne la même chose dans le monde,
// une fois la salle copiée à l'étage 2 — c'est la source de confusion à éviter.
const wallBottom = FLOOR + 1;
const wallTop = wallBottom + ROOM.wallHeight - 1;
const [DOOR_X1, DOOR_X2] = centredOpening(ROOM.minX, ROOM.maxX, ROOM.doorWidth);
const [DOOR_Z1, DOOR_Z2] = centredOpening(ROOM.minZ, ROOM.maxZ, ROOM.doorWidth);

test("le plan d'une salle tient sous la limite de 360 blocs par écriture", () => {
  const slices = slicesFor(CHUNKS[0]);
  assert.ok(slices.length > 0);
  for (const slice of slices) {
    assert.ok(slice.size <= DUNGEON.maxBlocksPerCall, `${slice.size} blocs dans une écriture`);
  }
});

test("le plan couvre le socle, le sol et les quatre murs d'une salle", () => {
  const plan = planChunk([0, 0, 0]);
  const blocks = new Set(plan.map((rect) => rect.block));
  assert.ok(blocks.has(DUNGEON.baseBlock), "socle");
  assert.ok(blocks.has(TEMPLATE.floorBlock), "sol");
  assert.ok(blocks.has(ROOM.wallBlock), "murs");
  assert.ok(blocks.has("Air"), "l'anneau de murs est effacé avant d'être redessiné");

  // Toutes les écritures restent dans le chunk.
  for (const rect of plan) {
    for (const axis of [0, 1, 2]) {
      assert.ok(rect.min[axis] >= 0 && rect.max[axis] < CHUNK_SIZE, "écriture hors du chunk");
    }
  }
});

test("l'outil construit les 49 salles, portes ouvertes et murs en place", () => {
  const world = createFakeWorld({ roomFloors: false });
  const builder = loadWorldCode("templateBuilder.js", world);

  for (let step = 0; step < 900; step += 1) {
    world.advance(1);
    builder.run("tick()");
  }

  assert.equal(world.events.logs.some((line) => /terminé/.test(line)), true, "le chantier se termine");
  for (const rect of world.events.rects) {
    assert.ok(rect.volume <= 360, `écriture de ${rect.volume} blocs`);
  }

  const baseX = 0;
  const baseZ = 0;
  for (const chunk of CHUNKS) {
    const offsetX = (chunk[0] - baseX) * CHUNK_SIZE;
    const offsetZ = (chunk[2] - baseZ) * CHUNK_SIZE;

    // Le socle et le sol, sur tout le chunk (les couloirs compris).
    assert.equal(world.storedBlock(offsetX + 5, 0, offsetZ + 5), DUNGEON.baseBlock);
    assert.equal(world.storedBlock(offsetX + 5, FLOOR, offsetZ + 5), TEMPLATE.floorBlock);
    assert.equal(world.storedBlock(offsetX + 30, FLOOR, offsetZ + 30), TEMPLATE.floorBlock);

    // Les quatre portes sont ouvertes, à la hauteur du passage.
    const doors = [
      [DOOR_X1, ROOM.minZ],
      [DOOR_X1, ROOM.maxZ],
      [ROOM.minX, DOOR_Z1],
      [ROOM.maxX, DOOR_Z1],
    ];
    for (const [x, z] of doors) {
      for (let tall = 0; tall < ROOM.doorHeight; tall += 1) {
        const block = world.storedBlock(offsetX + x, wallBottom + tall, offsetZ + z);
        assert.notEqual(block, ROOM.wallBlock, `porte bouchée en ${x}, ${z}`);
      }
    }

    // Le mur est plein ailleurs, et le linteau ferme le haut de la porte.
    const solid = [
      [ROOM.minX, ROOM.minZ],       // coin
      [ROOM.maxX, ROOM.maxZ],       // coin
      [DOOR_X1 - 1, ROOM.minZ],     // trumeau, juste à côté de la porte nord
      [ROOM.minX, DOOR_Z1 - 1],     // trumeau, juste à côté de la porte ouest
    ];
    for (const [x, z] of solid) {
      for (let y = wallBottom; y <= wallTop; y += 1) {
        assert.equal(world.storedBlock(offsetX + x, y, offsetZ + z), ROOM.wallBlock,
          `mur manquant en ${x}, ${y}, ${z}`);
      }
    }

    // Au-dessus de la porte, il reste un linteau : la porte ne monte pas jusqu'au
    // sommet du mur.
    assert.equal(world.storedBlock(offsetX + DOOR_X1, wallTop, offsetZ + ROOM.minZ), ROOM.wallBlock);
  }
});

test("/templates relance le chantier et /templates info le raconte", () => {
  const world = createFakeWorld({ roomFloors: false });
  const builder = loadWorldCode("templateBuilder.js", world);

  for (let step = 0; step < 40; step += 1) {
    world.advance(1);
    builder.run("tick()");
  }

  world.events.messages.length = 0;
  assert.equal(builder.run('playerCommand("p1", "/templates info")'), true);
  const text = world.events.messages.join("\n");
  assert.ok(/Salles modèles : \d+\/49/.test(text), `/templates info ne dit rien : ${text}`);

  // Relancer ne casse rien : le chantier repart de zéro, et le monde reste le
  // monde (les écritures sont les mêmes).
  assert.equal(builder.run('playerCommand("p1", "/templates")'), true);
  const before = world.events.rects.length;
  for (let step = 0; step < 60; step += 1) {
    world.advance(1);
    builder.run("tick()");
  }
  assert.ok(world.events.rects.length > before, "le chantier écrit de nouveau");
});

test("le générateur sait lire les salles que l'outil vient de bâtir", () => {
  // Le vrai contrat entre les deux World Codes : un monde vide, l'outil construit
  // les modèles, puis le jeu copie et meuble une salle à partir d'eux.
  const world = createFakeWorld({ roomFloors: false });
  const builder = loadWorldCode("templateBuilder.js", world);
  for (let step = 0; step < 900; step += 1) {
    world.advance(1);
    builder.run("tick()");
  }

  const game = loadWorldCode("worldCode.js", world);
  game.run('onPlayerJoin("p1")');
  for (let step = 0; step < 80; step += 1) {
    world.advance(1);
    game.run("tick(50)");
  }

  const position = world.player();
  const chunkX = Math.floor(position[0] / CHUNK_SIZE);
  const chunkZ = Math.floor(position[2] / CHUNK_SIZE);
  const baseX = chunkX * CHUNK_SIZE;
  const baseZ = chunkZ * CHUNK_SIZE;
  const bandY = DUNGEON.bandChunkY * CHUNK_SIZE;

  // Le sol vient du modèle bâti par l'outil, pas d'une constante du jeu.
  assert.equal(world.storedBlock(baseX + 16, bandY + FLOOR, baseZ + 16), TEMPLATE.floorBlock);
  // Et les murs sont là, au niveau que le modèle impose.
  const corner = world.storedBlock(baseX + ROOM.minX, bandY + wallBottom, baseZ + ROOM.minZ);
  assert.equal(corner, ROOM.wallBlock, "la salle copiée depuis le modèle n'a pas ses murs");
});
