import { execFileSync } from "node:child_process";
import vm from "node:vm";
import { readFileSync } from "node:fs";

let built = false;

/**
 * Régénère `world-code/` une fois par processus de test.
 *
 * Les tests qui chargent le fichier livré doivent tester le fichier *à jour* :
 * compiler depuis `src/` est la seule façon de ne pas valider une vieille sortie.
 * Le résultat est déterministe, donc deux fichiers de test qui compilent en même
 * temps écrivent exactement les mêmes octets.
 */
export function ensureBuilt() {
  if (built) return;
  execFileSync(process.execPath, ["tools/build-world-code.mjs"], {
    cwd: new URL("..", import.meta.url),
    stdio: "pipe",
  });
  built = true;
}

/** Un livrable chargé comme Bloxd le fait : un script global, sans import. */
export function loadWorldCode(file, world) {
  ensureBuilt();
  const context = vm.createContext({
    api: world.api,
    console: { log: () => {}, warn: () => {}, error: () => {} },
  });
  const code = readFileSync(new URL(`../world-code/${file}`, import.meta.url), "utf8");
  vm.runInContext(code, context, { filename: file });
  return {
    code,
    context,
    run: (expression) => vm.runInContext(expression, context),
  };
}
