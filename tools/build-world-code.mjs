#!/usr/bin/env node
// Compacte src/ en un seul script Bloxd : world-code/worldCode.js.
// `npm run build`, `npm run check`, `npm run watch`.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENTRY = path.join(ROOT, "src", "worldCode.js");
const OUT_DIR = path.join(ROOT, "world-code");
const OUT_FILE = path.join(OUT_DIR, "worldCode.js");
const CHECK_ONLY = process.argv.includes("--check");
const WATCH = process.argv.includes("--watch");

// Les callbacks que Bloxd lit sur le script. Perdre une affectation au passage
// du bundle, c'est perdre le tick ou la commande, sans aucune erreur visible.
const CALLBACKS = ["tick", "playerCommand", "onPlayerJoin", "onPlayerLeave", "onBlockStandStop"];

// Les appels dont dépend le jeu : une copie de chunk, l'écriture des murs (en
// rectangles), et le fondu au noir. Un bundle sans eux n'est pas ce jeu.
const REQUIRED_CALLS = ["copyChunk", "setBlockRect", "cameraTint"];

function validate(code) {
  if (/^\s*(?:import|export)\b/m.test(code)) {
    throw new Error("Le World Code généré ne doit contenir ni import ni export.");
  }
  for (const callback of CALLBACKS) {
    const assignment = new RegExp(`(?:^|[;,{}])\\s*${callback}\\s*=`);
    if (!assignment.test(code)) {
      throw new Error(`Callback Bloxd perdu au bundling : ${callback}`);
    }
  }
  for (const call of REQUIRED_CALLS) {
    if (!code.includes(call)) {
      throw new Error(`api.${call} n'est appelé nulle part dans le bundle.`);
    }
  }
  // Un garde-fou utile : la limite de setBlockRect est de 360 blocs par appel,
  // et elle est appliquée dans le code, pas ici.
  if (!code.includes("360")) {
    throw new Error("La limite de 360 blocs par setBlockRect a disparu du bundle.");
  }
}

function options(write) {
  return {
    entryPoints: [ENTRY],
    outfile: OUT_FILE,
    bundle: true,
    write,
    format: "esm",
    platform: "browser",
    target: "es2020",
    minify: true,
    // Les noms restent lisibles en jeu : un callback renommé n'est plus appelé.
    minifyIdentifiers: false,
    legalComments: "none",
    charset: "ascii",
    logLevel: "warning",
  };
}

function getOutput(result) {
  const output = result.outputFiles?.find((file) => path.resolve(file.path) === OUT_FILE);
  if (!output) throw new Error("esbuild n'a pas produit world-code/worldCode.js");
  const code = output.text.trim() + "\n";
  validate(code);
  return code;
}

function writeOutput(code) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT_FILE, code, "utf8");
  console.log(`world-code/worldCode.js généré (${code.length.toLocaleString("en-US")} caractères)`);
}

if (WATCH) {
  if (CHECK_ONLY) throw new Error("Utilise --watch ou --check, pas les deux.");
  const context = await esbuild.context({
    ...options(false),
    plugins: [
      {
        name: "write-validated-world-code",
        setup(build) {
          build.onEnd((result) => {
            if (result.errors.length) return;
            try {
              writeOutput(getOutput(result));
            } catch (error) {
              console.error(error.message || error);
            }
          });
        },
      },
    ],
  });
  await context.watch();
  console.log("Surveillance de src/ ; la sortie est world-code/worldCode.js.");
} else {
  const result = await esbuild.build(options(false));
  const code = getOutput(result);
  if (CHECK_ONLY) {
    if (!fs.existsSync(OUT_FILE) || fs.readFileSync(OUT_FILE, "utf8") !== code) {
      console.error("world-code/worldCode.js est périmé. Lance `npm run build`.");
      process.exitCode = 1;
    } else {
      console.log("world-code/worldCode.js est à jour.");
    }
  } else {
    writeOutput(code);
  }
}
