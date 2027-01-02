#!/usr/bin/env node
// Compacte src/ en scripts Bloxd, dans world-code/ :
//
//   world-code/worldCode.js       le jeu (src/worldCode.js)
//   world-code/templateBuilder.js l'outil qui construit les salles modèles
//
// `npm run build`, `npm run check`, `npm run watch`.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = path.join(ROOT, "world-code");
const CHECK_ONLY = process.argv.includes("--check");
const WATCH = process.argv.includes("--watch");

// Chaque livrable est un script autonome : collé seul dans Bloxd, il doit tourner
// sans l'autre. On vérifie donc, pour chacun, les callbacks qu'il doit déclarer et
// les appels d'API dont il dépend — un bundle qui perd un callback le perd sans
// aucune erreur visible, et une API absente ne se voit qu'en jeu.
const TARGETS = [
  {
    name: "worldCode",
    entry: "src/worldCode.js",
    file: "world-code/worldCode.js",
    what: "le jeu",
    callbacks: ["tick", "playerCommand", "onPlayerJoin", "onPlayerLeave", "onBlockStandStop"],
    calls: ["copyChunk", "setBlockRect", "cameraTint"],
  },
  {
    name: "templateBuilder",
    entry: "src/templateBuilder.js",
    file: "world-code/templateBuilder.js",
    what: "l'outil de construction des salles modèles",
    callbacks: ["tick", "playerCommand"],
    // Autonome veut dire : il ne copie pas de chunk et n'allume pas d'écran.
    calls: ["setBlockRect"],
  },
];

function outFile(target) {
  return path.join(ROOT, target.file);
}

function validate(target, code) {
  if (/^\s*(?:import|export)\b/m.test(code)) {
    throw new Error(`${target.file} : le World Code généré ne doit contenir ni import ni export.`);
  }
  for (const callback of target.callbacks) {
    const assignment = new RegExp(`(?:^|[;,{}])\\s*${callback}\\s*=`);
    if (!assignment.test(code)) {
      throw new Error(`${target.file} : callback Bloxd perdu au bundling : ${callback}`);
    }
  }
  for (const call of target.calls) {
    if (!code.includes(call)) {
      throw new Error(`${target.file} : api.${call} n'est appelé nulle part.`);
    }
  }
  // Un garde-fou utile : la limite de setBlockRect est de 360 blocs par appel, et
  // elle est appliquée dans le code, pas ici.
  if (!code.includes("360")) {
    throw new Error(`${target.file} : la limite de 360 blocs par setBlockRect a disparu.`);
  }
}

function options(write) {
  return {
    entryPoints: Object.fromEntries(TARGETS.map((target) => [target.name, path.join(ROOT, target.entry)])),
    outdir: OUT_DIR,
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

/** Les livrables validés, prêts à écrire (ou à comparer). */
function outputs(result) {
  const built = [];
  for (const target of TARGETS) {
    const file = outFile(target);
    const output = result.outputFiles?.find((candidate) => path.resolve(candidate.path) === file);
    if (!output) throw new Error(`esbuild n'a pas produit ${target.file}`);
    const code = output.text.trim() + "\n";
    validate(target, code);
    built.push({ target, file, code });
  }
  return built;
}

function writeOutputs(built) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const { target, file, code } of built) {
    fs.writeFileSync(file, code, "utf8");
    console.log(`${target.file} généré (${code.length.toLocaleString("en-US")} caractères) — ${target.what}`);
  }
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
              writeOutputs(outputs(result));
            } catch (error) {
              console.error(error.message || error);
            }
          });
        },
      },
    ],
  });
  await context.watch();
  console.log("Surveillance de src/ ; la sortie est world-code/.");
} else {
  const result = await esbuild.build(options(false));
  const built = outputs(result);
  if (CHECK_ONLY) {
    let stale = false;
    for (const { target, file, code } of built) {
      if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== code) {
        console.error(`${target.file} est périmé. Lance \`npm run build\`.`);
        stale = true;
      }
    }
    if (stale) process.exitCode = 1;
    else console.log("world-code/ est à jour.");
  } else {
    writeOutputs(built);
  }
}
