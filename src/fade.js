/*
 * Le fondu au noir entre deux niveaux, comme dans no-exit.
 *
 * Le client expose `cameraTint`, une teinte RGBA posée sur toute l'image : on
 * anime son alpha de 0 à 1 pour éteindre l'écran, on fait le travail pendant que
 * l'écran est noir, puis on revient de 1 à 0. Aucun bloc n'est écrit, rien ne
 * clignote, et le joueur ne voit jamais la téléportation.
 *
 * Trois temps, et un seul appel de `onBlack` :
 *
 *   out    alpha 0 → 1   (`outMs`)     puis on appelle `onBlack` une fois ;
 *   black  alpha = 1     (`holdMs`)    jusqu'à `release()` ;
 *   in     alpha 1 → 0   (`inMs`)      puis la teinte est retirée.
 */

import { FADE } from "./config.js";

export function createFades({ api }) {
  const states = new Map();

  function tint(playerId, alpha) {
    try {
      api.setClientOption(playerId, "cameraTint", alpha == null ? null : [0, 0, 0, alpha]);
    } catch (_) {
      // Option absente ou joueur parti : le fondu est décoratif, jamais bloquant.
    }
  }

  /** Commence un fondu au noir. `onBlack` est appelé une fois, écran éteint. */
  function start(playerId, onBlack) {
    if (states.has(playerId)) return false;
    states.set(playerId, {
      phase: "out",
      elapsed: 0,
      alpha: 0,
      onBlack: typeof onBlack === "function" ? onBlack : null,
      releaseRequested: false,
    });
    tint(playerId, 0);
    return true;
  }

  /** L'écran peut se rallumer : la téléportation et la copie sont faites. */
  function release(playerId) {
    const state = states.get(playerId);
    if (!state) return;
    state.releaseRequested = true;
  }

  function isFading(playerId) {
    return states.has(playerId);
  }

  function isBlack(playerId) {
    const state = states.get(playerId);
    return Boolean(state && (state.phase === "black" || state.alpha >= 1));
  }

  /** Retire la teinte et oublie l'état : joueur parti, ou arrêt propre. */
  function clear(playerId) {
    if (!states.has(playerId)) return;
    states.delete(playerId);
    tint(playerId, null);
  }

  function tick(elapsedMs) {
    const elapsed = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 50;
    for (const [playerId, state] of states) {
      state.elapsed += elapsed;

      if (state.phase === "out") {
        state.alpha = Math.min(1, state.elapsed / FADE.outMs);
        tint(playerId, state.alpha);
        if (state.alpha < 1) continue;
        // Écran noir : c'est ici, et une seule fois, que le travail se fait.
        state.phase = "black";
        state.elapsed = 0;
        state.alpha = 1;
        if (state.onBlack) {
          const work = state.onBlack;
          state.onBlack = null;
          work();
        }
        continue;
      }

      if (state.phase === "black") {
        if (!state.releaseRequested || state.elapsed < FADE.holdMs) continue;
        state.phase = "in";
        state.elapsed = 0;
        continue;
      }

      // phase "in"
      state.alpha = Math.max(0, 1 - state.elapsed / FADE.inMs);
      tint(playerId, state.alpha > 0 ? state.alpha : null);
      if (state.alpha > 0) continue;
      states.delete(playerId);
    }
  }

  return { start, release, isFading, isBlack, clear, tick, count: () => states.size };
}
