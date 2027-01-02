/*
 * Tous les nombres du jeu, en un objet.
 *
 * Rien ici n'est une distance « à l'écran » ni une devinette : `chunkSize` est ce
 * que Bloxd copie, `maxBlocksPerCall` est la limite documentée de `setBlockRect`,
 * et le reste sont des comptes de chunks ou de ticks.
 */

export const CHUNK_SIZE = 32;

/** La salle dans un chunk, en coordonnées locales — les bornes de la caméra. */
export const ROOM = {
  minX: 6,
  maxX: 25,
  minZ: 9,
  maxZ: 22,
  // Ouverture d'une porte : 4 blocs de large, centrés sur la face. Les deux
  // côtés font un nombre pair de cellules, donc 4 tombe exactement au milieu.
  doorWidth: 4,
  doorHeight: 3,
  // Hauteur des murs au-dessus du sol de la salle.
  wallHeight: 4,
  wallBlock: "Darkstone Bricks",
};

export const CAMERA = {
  height: 13.5,
  fov: 70,
  // Une caméra qui regarde exactement à la verticale n'a pas de « haut » : le
  // moteur prend alors le regard du joueur, et l'image tourne. Un bloc
  // d'inclinaison suffit à fixer l'orientation dans le monde.
  tilt: 1,
  roomBlendMs: 250,
  followBlendMs: 250,
  yBlendMs: 120,
};

export const DUNGEON = {
  chunkSize: CHUNK_SIZE,

  // Étage (en chunks) où les salles sont copiées : le « ciel » du jeu.
  // 2 = blocs 64 à 95.
  bandChunkY: 2,

  // Chunks générés autour du joueur : 1 = 3×3, les 8 chunks autour du sien.
  viewChunks: 1,

  // Budget d'un niveau. La carte est limitée : au-delà, on ne génère plus.
  maxTotalChunks: 40,

  // Un chunk copié par tick, un scan toutes les `scanTicks`.
  scanTicks: 4,
  copiesPerTick: 1,
  chunkLoadTicks: 2,
  maxQueued: 96,

  // Lectures d'un modèle avant de le désactiver pour la session.
  templateReadAttempts: 4,

  // Limite documentée : `setBlockRect` accepte 360 blocs par appel.
  maxBlocksPerCall: 360,

  // Le sol de la salle est lu dans le modèle ; le joueur est posé ce nombre de
  // blocs au-dessus de ce sol.
  landingAboveFloor: 2.5,

  // Filet anti-chute : fenêtre de `fallMargin` blocs sous le sol de la salle.
  fallMargin: 10,

  // Le chemin : entre 6 et 10 salles, chacune ouverte sur ses voisines du
  // chemin, toutes les autres faces murées.
  pathMinRooms: 6,
  pathMaxRooms: 10,

  // Tirage de l'origine d'un niveau, en chunks. ±100 000 blocs : deux joueurs ne
  // se rencontrent jamais, et un niveau repart d'une zone neuve.
  originChunkMin: -3125,
  originChunkMax: 3124,

  // La sortie : des blocs de portail au sol de la dernière salle. Marcher dessus
  // fait passer au niveau suivant.
  portalBlock: "Purple Portal",
  // Demi-largeur du carré de portail : 3 donne 6×6 blocs, centré dans la salle.
  portalHalfSize: 3,
  // Le portail se déclenche quand on MARCHE dessus : les pieds au niveau du
  // bloc (floorY + 1), pas quand on passe au-dessus en vol.
  portalStandMargin: 3,

  // Le socle des modèles : le sol d'une salle est le premier bloc qui n'est ni
  // de l'air, ni ce bloc-là.
  baseBlock: "Bedrock",
};

/**
 * Les salles modèles, telles que l'outil `world-code/templateBuilder.js` les
 * construit dans le monde. Le générateur ne s'en sert pas pour dessiner : il les
 * **lit** (voir `templates.js`). Les deux passent par ce même fichier pour ne
 * jamais se contredire sur la hauteur du sol ou la largeur des portes.
 */
export const TEMPLATE = {
  // Le sol des modèles. Il doit exister dans Bloxd, et ne pas être de l'air ni
  // du socle : la sonde du générateur prend le premier bloc qui n'est ni l'un
  // ni l'autre. C'est le seul réglage à changer pour un autre sol.
  floorBlock: "Darkstone Bricks",
  // Hauteur locale du sol, juste au-dessus du socle de Bedrock (0 → 1).
  floorLocal: 1,
  // Écritures de 360 blocs au plus par tick : un chantier qui ne bloque pas le
  // serveur, et qu'on peut interrompre sans laisser de salle à moitié faite.
  callsPerTick: 4,
  // Un chunk non envoyé répond deux ticks après la lecture qui le demande.
  probeTicks: 2,
  // Essais avant d'abandonner un chunk (49 chunks, un chantier d'environ 13 s).
  probeAttempts: 30,
  // L'outil démarre seul au chargement du monde : on le colle, on charge, les
  // salles se construisent, on le retire.
  autoStart: true,
};

export const FADE = {
  // Fondu au noir entre deux niveaux, comme dans no-exit : trois temps, puis
  // l'écran se rallume.
  outMs: 1000,
  holdMs: 250,
  inMs: 1000,
  colour: "#000000",
  // Attente maximale de la salle d'arrivée avant de rallumer l'écran quand même.
  arrivalTimeoutMs: 8000,
};
