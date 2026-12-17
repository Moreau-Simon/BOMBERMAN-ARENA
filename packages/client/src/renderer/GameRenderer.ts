/**
 * @module GameRenderer
 * @description Moteur de rendu Canvas utilisant les vrais sprites
 * de Super Bomberman 3 (SNES) pour un rendu authentique.
 *
 * Spritesheets utilisées :
 * - blockbuster.png : tuiles de la map BlockBuster (sol, murs, caisses)
 * - bomberman.png   : sprites du personnage jouable (marche, idle)
 * - items-effects.png : bombes et explosions
 *
 * Tous les sprites source font 16x16 (tuiles) ou 16x24 (personnages)
 * et sont upscalés au TILE_SIZE (48px) avec imageSmoothingEnabled = false
 * pour conserver le rendu pixel art net.
 */

import { EventBus } from './EventBus';
import { GameState, CellType, CharacterGender, MAP_WIDTH, MAP_HEIGHT, TILE_SIZE, EXPLOSION_DURATION_TICKS } from '@bomberman-arena/shared';
import * as path from 'path';
import * as fs from 'fs';


// ─── Chemin vers les assets ─────────────────────────────────────────
const ASSETS_DIR = path.resolve(__dirname, '..', '..', '..', '..', 'assets');

/**
 * Table thème → fichier de tuiles de la map.
 * Pour ajouter un nouveau thème : ajouter la valeur dans MAP_THEMES (shared/constants.ts)
 * ET ajouter ici l'entrée + le fichier PNG dans assets/maps/.
 */
const THEME_TILESETS: Record<string, string> = {
  URBAN:       path.join(ASSETS_DIR, 'maps', 'urbain_emeutes.png'),
  CAMPAGNE: path.join(ASSETS_DIR, 'maps', 'campagne.png'),
  // FUTURE: FOREST: path.join(ASSETS_DIR, 'maps', 'forest.png'),
};

/**
 * Thèmes dessinés comme une image de carte entière, et non comme une planche
 * de tuiles. `x`/`y` donnent le coin haut-gauche de la première case jouable
 * dans l'image, `pitch` la taille d'une case dans l'image en pixels.
 * Le reste de l'image est du décor, affiché autour de l'arène.
 */
const THEME_ARENAS: Record<string, { x: number; y: number; pitch: number }> = {
  CAMPAGNE: { x: 99, y: 55, pitch: 45 },
  URBAN:    { x: 99, y: 54, pitch: 45 },
};


// ─── Coordonnées des tuiles dans blockbuster.png (source 16x16) ────
//
// L'image BlockBuster mesure ~256x225 pixels.
// La carte affichée fait 15x13 tuiles (dont une bordure d'1 tuile).
// En bas de l'image, une bande "palette" contient les tuiles isolées.
//
// Disposition de la carte dans l'image :
//   Col 0      : bordure mur gris
//   Col 1..13  : zone de jeu (13 colonnes)
//   Col 14     : bordure mur gris
//   Row 0      : bordure mur gris
//   Row 1..11  : zone de jeu (11 lignes)
//   Row 12     : bordure mur gris
//
// On extrait les tuiles directement depuis la carte :
//   - Mur bordure     : (0, 0)   → coin haut-gauche
//   - Sol herbe        : (16, 16) → première case jouable
//   - Bloc indestructible : (32, 32) → position (1,1) du jeu = indices impairs
//
// Et depuis la bande palette en bas :
//   - Caisse destructible (brique rouge) : (~17, 209)
// ────────────────────────────────────────────────────────────────────

interface SrcRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const MAP_TILES: Record<string, SrcRect> = {
  /** Mur de bordure extérieure (gris métallique avec rivets) */
  BORDER:         { x: 0,  y: 0,  w: 16, h: 16 },
  /** Sol en herbe verte (motif croisillons du stage BlockBuster) */
  GRASS:          { x: 16, y: 16, w: 16, h: 16 },
  /** Bloc indestructible (carré gris sur fond vert) */
  INDESTRUCTIBLE: { x: 32, y: 32, w: 16, h: 16 },
  /** Caisse destructible (brique rouge/orange) depuis la palette */
  DESTRUCTIBLE:   { x: 17, y: 209, w: 16, h: 16 },
};

// ─── Personnages (assets/mobs/<perso>.png) ──────────────────────────
//
// 4 personnages : fermier / fermière (thème CAMPAGNE) et manifestant /
// manifestante (thème URBAN). Chaque planche fait 3 colonnes (frames de marche)
// x 3 lignes (BAS, HAUT, GAUCHE) de cellules 23x31 ; la droite est la ligne
// GAUCHE retournée horizontalement.
// ────────────────────────────────────────────────────────────────────

const CHAR_CELL_W = 23;
const CHAR_CELL_H = 31;

/** Nombre de frames d'animation par direction (marche cyclique) */
const CHAR_FRAMES_PER_DIR = 3;

/** Ligne de chaque direction dans la planche */
const CHAR_DIR_ROW: Record<string, number> = { DOWN: 0, UP: 1, LEFT: 2, RIGHT: 2 };

/** Taille de rendu du personnage sur le canvas (upscale x2 du pixel art) */
const CHAR_RENDER_W = CHAR_CELL_W * 2;
const CHAR_RENDER_H = CHAR_CELL_H * 2;

/** Fichier de planche selon le thème et le personnage attribué. */
const CHARACTER_SHEETS: Record<string, Record<CharacterGender, string>> = {
  CAMPAGNE: { HOMME: 'fermier-homme.png', FEMME: 'fermier-femme.png' },
  URBAN:    { HOMME: 'manifestant-homme.png', FEMME: 'manifestant-femme.png' },
};

/** Couleur d'anneau au sol par emplacement de joueur (distingue deux persos identiques). */
const PLAYER_SLOT_COLORS = ['#3498ff', '#ff4757', '#2ed573', '#ffd32a'];

// ─── Coordonnées des bombes dans items-effects.png ──────────────────
//
// En haut à gauche de l'image, on trouve les sprites de bombes
// (petites sphères noires/bleues). 3 frames pour l'animation
// de "tic-tac" (la bombe pulse).
// ────────────────────────────────────────────────────────────────────

// ─── Coordonnées exactes des bombes dans items-effects.png ──────────
// Mesurées au pixel près (sprites 16x16 purs, sans décalage) :
const BOMB_FRAMES: SrcRect[] = [
  { x: 4,  y: 7, w: 16, h: 16 }, // Bombe normale
  { x: 19, y: 7, w: 17, h: 16 }, // Bombe pulsation moyenne
  { x: 36, y: 7, w: 16, h: 16 }, // Bombe pulsation large
];

// ─── Coordonnées des 4 frames d'explosion dans items-effects.png ────
// Grille SNES 16x16 de droite à gauche :
const EXPLOSION_FRAMES: SrcRect[] = [
  { x: 144, y: 48, w: 16, h: 16 }, // 0: étincelle initiale
  { x: 112, y: 48, w: 16, h: 16 }, // 1: déploiement
  { x: 80,  y: 48, w: 16, h: 16 }, // 2: flamme pleine
  { x: 48,  y: 48, w: 16, h: 16 }, // 3: dissipation
];

// ─── Coordonnées exactes des 7 sprites de poubelle (poubelle.png) ────
// Mesurées au pixel près d'après le spritesheet source (800x600) :
// Les poubelles reposent toutes à Y = 90 (le sol).
const POUBELLE_FRAMES: SrcRect[] = [
  { x: 49,  y: 45, w: 37, h: 46 }, // 0: poubelle intacte fermée
  { x: 94,  y: 45, w: 35, h: 46 }, // 1: secousse / ouverture 1
  { x: 141, y: 45, w: 34, h: 46 }, // 2: secousse / ouverture 2
  { x: 185, y: 45, w: 34, h: 46 }, // 3: ouverture 3
  { x: 229, y: 55, w: 46, h: 36 }, // 4: écrasement 1
  { x: 284, y: 55, w: 46, h: 36 }, // 5: écrasement 2
  { x: 337, y: 60, w: 46, h: 31 }, // 6: tas de débris au sol
];

// ─── Bottes de foin (assets/blocks/botte-foin.png) ───────────────────
// Planche de 6 colonnes x 3 lignes de cases 48x48.
//   Lignes   : 0 = classique (1 PV), 1 = avec bonus (2 PV), 2 = unique (3 PV)
//   Colonnes : 0 intacte, 1 abîmée, 2 très abîmée (états de repos),
//              3-4 éclatement, 5 tas de paille (animation finale)
// L'animation de disparition est répartie sur les PV : chaque coup fait
// passer la botte à l'état de repos suivant, le dernier joue l'éclatement.
const HAY_BURST_FRAMES = [3, 4, 5];
const HAY_BURST_FRAME_MS = [130, 130, 200];
const HAY_BURST_TOTAL_MS = 460;
const HAY_HIT_MS = 320;

/** Colonne de repos d'une botte selon ses PV restants. */
function hayRestFrame(maxHp: number, hp: number): number {
  if (maxHp <= 1) return 0;
  if (maxHp === 2) return hp <= 1 ? 2 : 0;
  return hp >= 3 ? 0 : hp === 2 ? 1 : 2;
}

const HAY_DEBRIS_COLORS = ['#f1cd5a', '#fae388', '#c48d28'];

// ─── Poubelles urbaines : mêmes règles que les bottes ─────────────────
// Les 7 frames de POUBELLE_FRAMES sont réparties sur les PV :
//   0 intacte · 1-3 en feu (debout) · 4-6 renversée et fumante (fin)
//   Classique (1 PV) : frames 1 → 6 d'un coup
//   Avec bonus (2 PV) : coup 1 = en feu (1-3), coup 2 = renversée (4-6)
//   Unique (3 PV)     : coup 1 = feu naissant, coup 2 = grand feu, coup 3 = renversée
// Les poubelles avec bonus et unique restent vertes mais portent un discret
// ruban autour du bac (rouge ; jaune + trèfle), comme les ficelles des bottes.
const POUBELLE_DEBRIS_COLORS = ['#6b7280', '#e5e7eb', '#f59e0b', '#ef4444'];
const POUBELLE_FALL_FRAME_MS = 150;

/** Frame de repos d'une poubelle debout, selon ses PV restants (animée quand elle brûle). */
function poubelleRestFrame(maxHp: number, hp: number, now: number): number {
  if (maxHp <= 1 || hp >= maxHp) return 0;
  if (maxHp === 2) return 1 + (Math.floor(now / 150) % 3);
  return hp === 2 ? 1 + (Math.floor(now / 200) % 2) : 2 + (Math.floor(now / 130) % 2);
}

interface CrateTrack { hp: number; maxHp: number; hitAt: number }
interface CrateGhost { x: number; y: number; maxHp: number; startedAt: number }

// ─── Dimensions du canvas avec bordures ────────────────────────────
// Les cartes (800x600) sont affichées en entier, à l'échelle TILE_SIZE / pitch
// (48/45) : 854 x 640. La zone jouable (13x11 cases de 48 px) commence en
// (OFFSET_X, OFFSET_Y), ce qui laisse tout le décor visible autour.
const CANVAS_W = 854;
const CANVAS_H = 640;
const OFFSET_X = 106;  // Décalage X de la première case jouable
const OFFSET_Y = 58;   // Décalage Y de la première case jouable

export class GameRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private currentState: GameState | null = null;
  private playerId: string | null = null;
  private showDebug: boolean = false;
  private currentTheme: string = 'URBAN';

  // ─── Spritesheets ─────────────────────────────────────────────
  private mapImg!: HTMLImageElement;
  /** Planche des bottes de foin : caisses destructibles du thème campagne. */
  private hayImg!: HTMLImageElement;
  /** Suivi des PV de chaque caisse (clé "x,y") pour détecter les coups reçus. */
  private crateTracks: Map<string, CrateTrack> = new Map();
  /** Caisses (bottes, poubelles) détruites dont l'animation de disparition est en cours. */
  private crateGhosts: CrateGhost[] = [];
  private lastCrateTick = -1;
  /** Planches de personnages, indexées par `${thème}_${personnage}`. */
  private charImgs: Record<string, HTMLImageElement> = {};
  private effectsImg!: HTMLImageElement;
  private poubelleImg!: HTMLImageElement;
  private poubelleCanvas: HTMLCanvasElement | null = null;
  private imagesLoaded = 0;
  private readonly totalImages = 5;

  // ─── Animation ────────────────────────────────────────────────
  private animFrame = 0;
  private lastAnimTime = 0;
  private lastPositions: Map<string, { x: number; y: number }> = new Map();
  private playerMoving: Map<string, boolean> = new Map();

  constructor(private eventBus: EventBus) {
    this.canvas = document.getElementById('gameCanvas') as HTMLCanvasElement;
    this.ctx = this.canvas.getContext('2d')!;

    // Taille du canvas = zone de jeu + 2 tuiles de bordure
    this.canvas.width = CANVAS_W;
    this.canvas.height = CANVAS_H;

    // CRUCIAL : désactiver l'anti-aliasing pour le pixel art
    this.ctx.imageSmoothingEnabled = false;

    // Charger les spritesheets
    this.mapImg = this.loadImage(THEME_TILESETS['URBAN']);
    this.hayImg = this.loadImage(path.join(ASSETS_DIR, 'blocks', 'botte-foin.png'));
    for (const [theme, sheets] of Object.entries(CHARACTER_SHEETS)) {
      for (const [gender, file] of Object.entries(sheets)) {
        this.charImgs[`${theme}_${gender}`] = this.loadImage(path.join(ASSETS_DIR, 'mobs', file));
      }
    }
    this.effectsImg = this.loadImage(path.join(ASSETS_DIR, 'effects', 'items-effects.png'));
    this.poubelleImg = this.loadImage(path.join(ASSETS_DIR, 'blocks', 'poubelle.png'), () => {
      this.preprocessPoubelleImage();
    });

    this.subscribeToEvents();
    this.startRenderLoop();
  }

  /**
   * Pré-traite poubelle.png : supprime le fond blanc (→ transparent).
   * Stocke le résultat directement dans poubelleCanvas pour un rendu instantané.
   */
  private preprocessPoubelleImage(): void {
    const img = this.poubelleImg;
    if (!img.naturalWidth || !img.naturalHeight) return;

    try {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const cCtx = c.getContext('2d', { willReadFrequently: true });
      if (!cCtx) return;

      cCtx.drawImage(img, 0, 0);
      const imageData = cCtx.getImageData(0, 0, c.width, c.height);
      const data = imageData.data;

      // Remplacer les pixels blancs / quasi-blancs par du transparent
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] > 230 && data[i + 1] > 230 && data[i + 2] > 230) {
          data[i + 3] = 0;
        }
      }

      cCtx.putImageData(imageData, 0, 0);
      this.poubelleCanvas = c;
      console.log('[GameRenderer] 🗑️ Fond blanc de poubelle.png supprimé avec succès !');
    } catch (e) {
      console.warn('[GameRenderer] Preprocessing poubelle échoué, utilisation de l\'original :', e);
    }
  }

  /**
   * Charge une image et incrémente le compteur de chargement.
   * Utilise une Data URI base64 pour éviter le tainting du canvas par Electron / Chromium.
   */
  private loadImage(filePath: string, onLoaded?: () => void): HTMLImageElement {
    const img = new Image();

    img.onload = () => {
      this.imagesLoaded++;
      console.log(`[GameRenderer] ✅ Sprite chargé (${this.imagesLoaded}/${this.totalImages}): ${path.basename(filePath)}`);
      if (onLoaded) onLoaded();
    };
    img.onerror = () => {
      this.imagesLoaded++;
      console.error(`[GameRenderer] ❌ Erreur de chargement: ${filePath}`);
    };

    try {
      if (fs.existsSync(filePath)) {
        const ext = path.extname(filePath).toLowerCase();
        const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png';
        const b64 = fs.readFileSync(filePath).toString('base64');
        img.src = `data:${mime};base64,${b64}`;
      } else {
        img.src = filePath;
      }
    } catch {
      img.src = filePath;
    }

    return img;
  }

  /**
   * S'abonne aux événements du bus pour recevoir l'état du jeu.
   */
  private subscribeToEvents(): void {
    this.eventBus.on('state:update', (state) => {
      this.currentState = state;
      if (state.theme && state.theme !== this.currentTheme) {
        this.currentTheme = state.theme;
        this.reloadMapTileset(state.theme);
      }
    });

    // Quand la partie démarre, recharger le tileset selon le thème choisi
    this.eventBus.on('game:start', (payload) => {
      const theme = payload?.theme ?? this.currentState?.theme ?? 'URBAN';
      if (theme !== this.currentTheme) {
        console.log(`[GameRenderer] Changement de thème : ${this.currentTheme} → ${theme}`);
        this.currentTheme = theme;
        this.reloadMapTileset(theme);
      }
      console.log('[GameRenderer] game:start reçu, thème =', theme);
    });

    this.eventBus.on('network:connected', (payload) => {
      this.playerId = payload.playerId;
    });

    this.eventBus.on('input:toggle_debug', () => {
      this.showDebug = !this.showDebug;
    });

    this.eventBus.on('game:quit', () => {
      this.currentState = null;
      this.lastPositions.clear();
      this.playerMoving.clear();
    });
  }

  /** Recharge le tileset de la map selon le thème (base64 pour Electron). */
  private reloadMapTileset(theme: string): void {
    const tilesetPath = THEME_TILESETS[theme] ?? THEME_TILESETS['URBAN'];
    this.imagesLoaded--; // on va recharger 1 image
    this.mapImg = this.loadImage(tilesetPath, () => {
      console.log(`[GameRenderer] ✅ Tileset rechargé pour thème "${theme}"`);
    });
  }

  /**
   * Boucle de rendu à ~60 FPS via requestAnimationFrame.
   */
  private startRenderLoop(): void {
    const loop = (time: number) => {
      // Cycle d'animation : change de frame toutes les 180ms
      if (time - this.lastAnimTime > 180) {
        this.animFrame = (this.animFrame + 1) % CHAR_FRAMES_PER_DIR;
        this.lastAnimTime = time;
      }
      this.render();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  // ═══════════════════════════════════════════════════════════════
  // HELPERS DE DESSIN
  // ═══════════════════════════════════════════════════════════════

  /**
   * Dessine une portion d'un spritesheet sur le canvas.
   * Supporte le flip horizontal (pour le mouvement DROITE).
   */
  private drawSprite(
    img: HTMLImageElement,
    src: SrcRect,
    destX: number,
    destY: number,
    destW: number = TILE_SIZE,
    destH: number = TILE_SIZE,
    flipH: boolean = false,
  ): void {
    if (!img.complete || !img.naturalWidth) return;

    if (flipH) {
      this.ctx.save();
      this.ctx.translate(destX + destW, destY);
      this.ctx.scale(-1, 1);
      this.ctx.drawImage(img, src.x, src.y, src.w, src.h, 0, 0, destW, destH);
      this.ctx.restore();
    } else {
      this.ctx.drawImage(img, src.x, src.y, src.w, src.h, destX, destY, destW, destH);
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // RENDU PRINCIPAL
  // ═══════════════════════════════════════════════════════════════

  private render(): void {
    this.ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);

    // Fond noir pour les zones hors carte
    this.ctx.fillStyle = '#111';
    this.ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    if (!this.currentState || this.imagesLoaded < this.totalImages) {
      this.renderLoading();
      return;
    }

    // Un thème en mode fond de carte apporte son propre décor : pas de bordure
    if (!THEME_ARENAS[this.currentTheme]) {
      this.renderBorderWalls();
    }
    this.renderMap(this.currentState.map);
    this.renderBombs(this.currentState);
    this.renderExplosions(this.currentState);
    
    // Afficher l'overlay de debug seulement si activé (touche F3)
    if (this.showDebug) {
      this.renderDebugInfo(this.currentState);
    }

    try {
      this.renderPlayers(this.currentState);
    } catch (e: any) {
      this.ctx.fillStyle = 'red';
      this.ctx.font = '14px monospace';
      this.ctx.fillText(`Erreur renderPlayers: ${e.message}`, 20, 100);
    }
  }

  private renderDebugInfo(state: GameState): void {
    this.ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
    this.ctx.fillRect(10, 10, 300, 80);
    this.ctx.fillStyle = 'white';
    this.ctx.font = '12px monospace';
    this.ctx.textAlign = 'left';
    
    this.ctx.fillText(`Local Player ID: ${this.playerId}`, 15, 25);
    this.ctx.fillText(`Players count: ${state.players.length}`, 15, 40);
    
    if (state.players.length > 0) {
      const p = state.players[0];
      this.ctx.fillText(`P1 Pos: ${p.position?.x}, ${p.position?.y}`, 15, 55);
      this.ctx.fillText(`P1 Alive: ${p.isAlive}`, 15, 70);
    }
  }

  /**
   * Écran de chargement / attente du serveur avec animation du Bomberman.
   */
  private renderLoading(): void {
    const text = this.imagesLoaded < this.totalImages
      ? `Chargement des sprites... (${this.imagesLoaded}/${this.totalImages})`
      : 'En attente du serveur...';

    const centerX = CANVAS_W / 2;
    const centerY = CANVAS_H / 2;

    // Si le sprite du personnage est chargé, on l'affiche animé en train de marcher
    const loadingImg = this.charImgs['CAMPAGNE_HOMME'];
    if (loadingImg && loadingImg.complete && loadingImg.naturalWidth > 0) {
      // Ombre sous les pieds
      this.ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
      this.ctx.beginPath();
      this.ctx.ellipse(centerX, centerY - 15, 24, 8, 0, 0, Math.PI * 2);
      this.ctx.fill();

      const scale = 1.3;
      const drawW = CHAR_RENDER_W * scale;
      const drawH = CHAR_RENDER_H * scale;

      this.drawSprite(
        loadingImg,
        { x: (this.animFrame % CHAR_FRAMES_PER_DIR) * CHAR_CELL_W, y: 0, w: CHAR_CELL_W, h: CHAR_CELL_H },
        centerX - drawW / 2,
        centerY - drawH - 10,
        drawW,
        drawH,
        false
      );
    }

    this.ctx.fillStyle = '#e94560';
    this.ctx.font = '14px monospace';
    this.ctx.textAlign = 'center';
    this.ctx.fillText(text, centerX, centerY + 25);
  }

  // ═══════════════════════════════════════════════════════════════
  // RENDU DE LA MAP
  // ═══════════════════════════════════════════════════════════════

  /**
   * Dessine la bordure de murs extérieurs autour de la zone jouable.
   * Reproduit le cadre gris métallique du stage BlockBuster.
   */
  private renderBorderWalls(): void {
    // Rangée du haut et du bas
    for (let x = 0; x < MAP_WIDTH + 2; x++) {
      this.drawSprite(this.mapImg, MAP_TILES.BORDER, x * TILE_SIZE, 0);
      this.drawSprite(this.mapImg, MAP_TILES.BORDER, x * TILE_SIZE, (MAP_HEIGHT + 1) * TILE_SIZE);
    }
    // Colonne gauche et droite (sans les coins, déjà dessinés)
    for (let y = 1; y <= MAP_HEIGHT; y++) {
      this.drawSprite(this.mapImg, MAP_TILES.BORDER, 0, y * TILE_SIZE);
      this.drawSprite(this.mapImg, MAP_TILES.BORDER, (MAP_WIDTH + 1) * TILE_SIZE, y * TILE_SIZE);
    }
  }

  /**
   * Dessine la zone jouable : sol vert + blocs + caisses / poubelles.
   * Chaque case est d'abord remplie d'herbe, puis le bloc/caisse
   * est dessiné par-dessus si nécessaire.
   */
  private renderMap(map: CellType[][]): void {
    const arena = THEME_ARENAS[this.currentTheme];
    if (arena) {
      this.renderArenaBackground(arena, map);
      return;
    }

    const isUrban = this.currentTheme === 'URBAN';
    const crates = this.currentState?.crates;

    for (let y = 0; y < MAP_HEIGHT; y++) {
      for (let x = 0; x < MAP_WIDTH; x++) {
        const destX = OFFSET_X + x * TILE_SIZE;
        const destY = OFFSET_Y + y * TILE_SIZE;

        // 1. Toujours dessiner le sol en herbe d'abord
        this.drawSprite(this.mapImg, MAP_TILES.GRASS, destX, destY);

        // 2. Dessiner les obstacles par-dessus
        const cell = map[y][x];
        if (cell === 1) {
          // Bloc indestructible (béton gris)
          this.drawSprite(this.mapImg, MAP_TILES.INDESTRUCTIBLE, destX, destY);
        } else if (cell === 2) {
          if (isUrban) {
            // En thème urbain : toujours dessiner une poubelle (drawPoubelle gère son propre fallback)
            const crate = crates?.find((c: any) => c.x === x && c.y === y);
            this.drawPoubelle(destX, destY, crate);
          } else {
            // Caisse destructible classique (brique rouge)
            this.drawSprite(this.mapImg, MAP_TILES.DESTRUCTIBLE, destX, destY);
          }
        }
      }
    }
  }

  /**
   * Dessine un thème fourni sous forme d'image de carte entière.
   * L'image est mise à l'échelle pour que ses cases jouables tombent pile
   * sur l'arène ; ce qui déborde reste visible et sert de décor.
   */
  private renderArenaBackground(
    arena: { x: number; y: number; pitch: number },
    map: CellType[][],
  ): void {
    const img = this.mapImg;
    if (!img.complete || !img.naturalWidth) return;

    const scale = TILE_SIZE / arena.pitch;
    const dx = OFFSET_X - arena.x * scale;
    const dy = OFFSET_Y - arena.y * scale;
    this.ctx.drawImage(img, dx, dy, img.naturalWidth * scale, img.naturalHeight * scale);

    // Les caisses ne sont pas peintes dans l'image : elles sont posées par-dessus
    // (poubelles animées en urbain, bottes de foin en campagne)
    const isUrban = this.currentTheme === 'URBAN';
    this.syncCrates();
    const crates = this.currentState?.crates;
    for (let y = 0; y < MAP_HEIGHT; y++) {
      for (let x = 0; x < MAP_WIDTH; x++) {
        if (map[y][x] !== 2) continue;
        const destX = OFFSET_X + x * TILE_SIZE;
        const destY = OFFSET_Y + y * TILE_SIZE;
        const crate = crates?.find((c: any) => c.x === x && c.y === y);
        if (isUrban) {
          this.drawPoubelle(destX, destY, crate);
        } else {
          this.drawHay(destX, destY, crate);
        }
      }
    }

    this.drawCrateGhosts();
  }

  /**
   * Compare les PV des bottes à ceux de l'image précédente : un PV perdu
   * déclenche l'animation de coup, une botte disparue déclenche son éclatement.
   * Le suivi est réinitialisé quand une nouvelle manche démarre.
   */
  private syncCrates(): void {
    const state = this.currentState;
    if (!state) return;
    const now = Date.now();
    const crates = state.crates ?? [];

    let reset = state.tick < this.lastCrateTick;
    this.lastCrateTick = state.tick;
    for (const crate of crates) {
      const t = this.crateTracks.get(`${crate.x},${crate.y}`);
      if (t && (crate.hp > t.hp || crate.maxHp !== t.maxHp)) reset = true;
      if (!t && this.crateTracks.size > 0) reset = true;
    }
    if (reset) {
      this.crateTracks.clear();
      this.crateGhosts = [];
    }

    const present = new Set<string>();
    for (const crate of crates) {
      const key = `${crate.x},${crate.y}`;
      present.add(key);
      const t = this.crateTracks.get(key);
      if (!t) {
        this.crateTracks.set(key, { hp: crate.hp, maxHp: crate.maxHp, hitAt: 0 });
      } else if (crate.hp < t.hp) {
        t.hp = crate.hp;
        t.hitAt = now;
      }
    }
    for (const [key, t] of this.crateTracks) {
      if (present.has(key)) continue;
      const [x, y] = key.split(',').map(Number);
      this.crateGhosts.push({ x, y, maxHp: t.maxHp, startedAt: now });
      this.crateTracks.delete(key);
    }
    this.crateGhosts = this.crateGhosts.filter((g) => now - g.startedAt < HAY_BURST_TOTAL_MS);
  }

  /** Dessine une botte debout : état de repos selon ses PV, avec secousse après un coup. */
  private drawHay(destX: number, destY: number, crate?: any): void {
    if (!this.hayImg.complete || !this.hayImg.naturalWidth) return;
    const maxHp = crate?.maxHp ?? 1;
    const hp = crate?.hp ?? maxHp;
    const track = crate ? this.crateTracks.get(`${crate.x},${crate.y}`) : undefined;
    const age = track?.hitAt ? Date.now() - track.hitAt : Infinity;

    const shake = age < HAY_HIT_MS ? Math.round(Math.sin(age / 18) * 3 * (1 - age / HAY_HIT_MS)) : 0;
    const row = Math.min(Math.max(maxHp, 1), 3) - 1;
    this.ctx.drawImage(
      this.hayImg,
      hayRestFrame(maxHp, hp) * TILE_SIZE, row * TILE_SIZE, TILE_SIZE, TILE_SIZE,
      destX + shake, destY, TILE_SIZE, TILE_SIZE,
    );
    if (age < HAY_HIT_MS) this.drawDebris(destX, destY, age, 7, crate.x * 7 + crate.y, HAY_DEBRIS_COLORS);
  }

  /** Dessine l'animation de disparition des caisses détruites (botte ou poubelle selon le thème). */
  private drawCrateGhosts(): void {
    const now = Date.now();
    const urban = this.currentTheme === 'URBAN';
    for (const g of this.crateGhosts) {
      const age = now - g.startedAt;
      const destX = OFFSET_X + g.x * TILE_SIZE;
      const destY = OFFSET_Y + g.y * TILE_SIZE;
      if (urban) {
        this.drawPoubelleGhost(destX, destY, g, age);
        continue;
      }
      if (!this.hayImg.complete || !this.hayImg.naturalWidth) continue;
      let acc = 0;
      let idx = HAY_BURST_FRAMES.length - 1;
      for (let i = 0; i < HAY_BURST_FRAME_MS.length; i++) {
        acc += HAY_BURST_FRAME_MS[i];
        if (age < acc) { idx = i; break; }
      }
      const row = Math.min(Math.max(g.maxHp, 1), 3) - 1;
      const fadeStart = HAY_BURST_TOTAL_MS - HAY_BURST_FRAME_MS[2];
      this.ctx.save();
      if (age > fadeStart) this.ctx.globalAlpha = Math.max(0, 1 - (age - fadeStart) / HAY_BURST_FRAME_MS[2]);
      this.ctx.drawImage(
        this.hayImg,
        HAY_BURST_FRAMES[idx] * TILE_SIZE, row * TILE_SIZE, TILE_SIZE, TILE_SIZE,
        destX, destY, TILE_SIZE, TILE_SIZE,
      );
      this.ctx.restore();
      this.drawDebris(destX, destY, age, 14, g.x * 7 + g.y, HAY_DEBRIS_COLORS);
    }
  }

  /** Brins de paille ou déchets projetés (déterministes selon la case) après un coup ou l'éclatement. */
  private drawDebris(
    destX: number, destY: number, age: number, count: number, seed: number, colors: string[],
  ): void {
    const life = HAY_BURST_TOTAL_MS;
    if (age >= life) return;
    this.ctx.save();
    this.ctx.globalAlpha = 1 - age / life;
    for (let i = 0; i < count; i++) {
      const angle = (i + seed) * 2.4;
      const speed = 0.05 + (((i * 37 + seed) % 10) / 10) * 0.08;
      const px = destX + TILE_SIZE / 2 + Math.cos(angle) * speed * age * 3;
      const py = destY + TILE_SIZE / 2 - 6 + Math.sin(angle) * speed * age * 1.6 + age * age * 0.00035;
      this.ctx.fillStyle = colors[i % colors.length];
      this.ctx.fillRect(Math.round(px), Math.round(py), 4, 2);
    }
    this.ctx.restore();
  }

  /**
   * Dessine une poubelle debout : état de repos selon ses PV, secousse après un coup,
   * couleur et emblème selon son type (classique, avec bonus, unique).
   * Parfaitement centrée horizontalement sur la case 48x48 et posée au sol.
   */
  private drawPoubelle(destX: number, destY: number, crate?: any): void {
    const maxHp = crate?.maxHp ?? 1;
    const hp = crate?.hp ?? maxHp;
    const track = crate ? this.crateTracks.get(`${crate.x},${crate.y}`) : undefined;
    const age = track?.hitAt ? Date.now() - track.hitAt : Infinity;
    const shake = age < HAY_HIT_MS ? Math.round(Math.sin(age / 18) * 3 * (1 - age / HAY_HIT_MS)) : 0;

    this.drawPoubelleFrame(destX + shake, destY, poubelleRestFrame(maxHp, hp, Date.now()), maxHp, 1);
    if (age < HAY_HIT_MS) this.drawDebris(destX, destY, age, 7, crate.x * 7 + crate.y, POUBELLE_DEBRIS_COLORS);
  }

  /** Animation de disparition : feu puis chute (classique), ou seulement la chute (2 et 3 PV). */
  private drawPoubelleGhost(destX: number, destY: number, g: CrateGhost, age: number): void {
    const firstFrame = g.maxHp <= 1 ? 1 : 4;
    const frames = POUBELLE_FRAMES.length - firstFrame;
    const frameMs = g.maxHp <= 1 ? HAY_BURST_TOTAL_MS / frames : POUBELLE_FALL_FRAME_MS;
    const total = frameMs * frames;
    if (age >= total) return;
    const idx = firstFrame + Math.min(frames - 1, Math.floor(age / frameMs));
    const fade = Math.min(1, (total - age) / 120);
    this.drawPoubelleFrame(destX, destY, idx, g.maxHp, fade);
    this.drawDebris(destX, destY, age, 12, g.x * 7 + g.y, POUBELLE_DEBRIS_COLORS);
  }

  private drawPoubelleFrame(destX: number, destY: number, frameIndex: number, maxHp: number, alpha: number): void {
    const imgSource: CanvasImageSource = this.poubelleCanvas || this.poubelleImg;
    if (!imgSource) {
      this.ctx.fillStyle = '#5a6a5a';
      this.ctx.fillRect(destX + 8, destY + 6, TILE_SIZE - 16, TILE_SIZE - 10);
      return;
    }

    frameIndex = Math.min(Math.max(0, frameIndex), POUBELLE_FRAMES.length - 1);
    const frame = POUBELLE_FRAMES[frameIndex];
    const drawX = destX + Math.round((TILE_SIZE - frame.w) / 2);
    const drawY = destY + (TILE_SIZE - frame.h) - 1;

    try {
      this.ctx.save();
      this.ctx.globalAlpha = alpha;
      this.ctx.drawImage(imgSource, frame.x, frame.y, frame.w, frame.h, drawX, drawY, frame.w, frame.h);
      this.ctx.restore();
    } catch {
      this.ctx.restore();
      this.ctx.fillStyle = '#5a6a5a';
      this.ctx.fillRect(destX + 8, destY + 6, TILE_SIZE - 16, TILE_SIZE - 10);
      return;
    }

    // Accents discrets : uniquement sur la poubelle debout (frames 0 à 3)
    if (maxHp >= 2 && frameIndex <= 3) {
      this.drawPoubelleAccents(drawX, drawY, frame.w, maxHp, alpha);
    }
  }

  /**
   * Ruban fin autour du bac : rouge (avec bonus) ou jaune avec un petit trèfle
   * blanc (unique), plus une étincelle qui scintille de temps en temps.
   */
  private drawPoubelleAccents(drawX: number, drawY: number, w: number, maxHp: number, alpha: number): void {
    const x0 = drawX + 7;
    const width = Math.max(10, w - 14);
    this.ctx.save();
    this.ctx.globalAlpha = alpha;
    if (maxHp >= 3) {
      this.ctx.fillStyle = '#f2c230';
      this.ctx.fillRect(x0, drawY + 25, width, 2);
      this.ctx.fillRect(x0, drawY + 34, width, 2);
      this.ctx.fillStyle = '#ffffff';
      const cx = drawX + Math.round(w / 2);
      this.ctx.fillRect(cx - 1, drawY + 29, 3, 3);
      this.ctx.fillRect(cx, drawY + 28, 1, 5);
      this.ctx.fillRect(cx - 2, drawY + 30, 5, 1);
    } else {
      this.ctx.fillStyle = '#c93a3a';
      this.ctx.fillRect(x0, drawY + 27, width, 2);
    }
    this.ctx.restore();
    if (Math.floor(Date.now() / 450) % 4 === 0) {
      this.drawSparkle(drawX + w - 5, drawY + 22, maxHp >= 3 ? '#fff6a8' : '#ffffff');
    }
  }

  private drawSparkle(x: number, y: number, color: string): void {
    this.ctx.fillStyle = color;
    this.ctx.fillRect(x, y - 1, 1, 3);
    this.ctx.fillRect(x - 1, y, 3, 1);
  }

  // ═══════════════════════════════════════════════════════════════
  // RENDU DES JOUEURS (Bomberman animé)
  // ═══════════════════════════════════════════════════════════════

  /**
   * Dessine les joueurs avec le vrai sprite Bomberman.
   * Utilise l'interpolation (Exponential Smoothing) pour un rendu fluide.
   */
  private renderPlayers(state: GameState): void {
    for (let i = 0; i < state.players.length; i++) {
      const player = state.players[i];
      if (!player.isAlive) continue;

      // 1. Interpolation fluide (Lissage exponentiel)
      let renderPos = this.lastPositions.get(player.id);
      if (!renderPos) {
        renderPos = { x: player.position.x, y: player.position.y };
      } else {
        renderPos.x += (player.position.x - renderPos.x) * 0.4;
        renderPos.y += (player.position.y - renderPos.y) * 0.4;
      }
      this.lastPositions.set(player.id, renderPos);

      // 2. Détection du mouvement pour l'animation
      const vx = player.velocity?.x || 0;
      const vy = player.velocity?.y || 0;
      const isMoving = Math.abs(vx) > 0.1 || Math.abs(vy) > 0.1;
      const frame = isMoving ? this.animFrame : 0;
      const direction = player.direction || 'DOWN';
      const flipH = direction === 'RIGHT';

      // Personnage attribué (aléatoire côté serveur) selon le thème de la carte
      const gender: CharacterGender = player.character ?? (i % 2 === 0 ? 'HOMME' : 'FEMME');
      const charImg = this.charImgs[`${this.currentTheme in CHARACTER_SHEETS ? this.currentTheme : 'URBAN'}_${gender}`];

      // pixelX et pixelY sont au centre de la hitbox du joueur
      const pixelX = OFFSET_X + renderPos.x * TILE_SIZE;
      const pixelY = OFFSET_Y + renderPos.y * TILE_SIZE;

      // Centrage horizontal parfait
      const destX = Math.round(pixelX - CHAR_RENDER_W / 2);
      // Pieds posés au sol de la case (1px de marge sur le bas de la tuile)
      const destY = Math.round(pixelY + (TILE_SIZE / 2) - CHAR_RENDER_H - 1);

      // Anneau coloré au sol : identifie le joueur même si deux persos sont identiques
      this.ctx.save();
      this.ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
      this.ctx.beginPath();
      this.ctx.ellipse(pixelX, destY + CHAR_RENDER_H - 3, 19, 7, 0, 0, Math.PI * 2);
      this.ctx.fill();
      this.ctx.strokeStyle = PLAYER_SLOT_COLORS[i % PLAYER_SLOT_COLORS.length];
      this.ctx.lineWidth = 3;
      this.ctx.stroke();
      this.ctx.restore();

      this.drawSprite(
        charImg,
        {
          x: frame % CHAR_FRAMES_PER_DIR * CHAR_CELL_W,
          y: (CHAR_DIR_ROW[direction] ?? 0) * CHAR_CELL_H,
          w: CHAR_CELL_W,
          h: CHAR_CELL_H,
        },
        destX, destY,
        CHAR_RENDER_W, CHAR_RENDER_H,
        flipH,
      );

      // Indicateur visuel : pseudo du joueur
      const isLocal = this.playerId !== null ? player.id === this.playerId : i === 0;
      if (state.players.length > 1 || isLocal) {
        const tagText = (player.name || '').trim() || `P${i + 1}`;
        const tagColor = isLocal ? '#38ef7d' : '#ff4757';

        // Si le joueur est en haut de la map, afficher en dessous pour ne pas couper
        const nearTop = renderPos.y < 1;
        const tagY = nearTop ? (destY + CHAR_RENDER_H + 12) : (destY - 4);

        this.ctx.save();
        this.ctx.font = 'bold 12px monospace';
        this.ctx.textAlign = 'center';
        this.ctx.fillStyle = tagColor;
        this.ctx.strokeStyle = 'rgba(0, 0, 0, 0.9)';
        this.ctx.lineWidth = 3;
        this.ctx.strokeText(tagText, pixelX, tagY);
        this.ctx.fillText(tagText, pixelX, tagY);
        this.ctx.restore();
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // RENDU DES BOMBES
  // ═══════════════════════════════════════════════════════════════

  /**
   * Dessine les bombes actives avec l'animation de pulsation.
   * Parfaitement centrées dans la case 48x48.
   */
  private renderBombs(state: GameState): void {
    const bombSize = 40; // 40px dans une case 48px = 4px de marge de chaque côté
    for (const bomb of state.bombs) {
      const cellX = OFFSET_X + bomb.position.x * TILE_SIZE;
      const cellY = OFFSET_Y + bomb.position.y * TILE_SIZE;

      const destX = cellX + Math.round((TILE_SIZE - bombSize) / 2);
      const destY = cellY + Math.round((TILE_SIZE - bombSize) / 2);

      // Cycle entre les 3 frames de bombe pour l'effet pulsant
      const bombSrc = BOMB_FRAMES[this.animFrame % BOMB_FRAMES.length];
      this.drawSprite(this.effectsImg, bombSrc, destX, destY, bombSize, bombSize);
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // RENDU DES EXPLOSIONS
  // ═══════════════════════════════════════════════════════════════

  /**
   * Dessine les explosions actives avec animation de flamme évolutive.
   * Cadrées pleine case sur chaque tuile touchée.
   */
  private renderExplosions(state: GameState): void {
    for (const explosion of state.explosions) {
      const destX = OFFSET_X + explosion.position.x * TILE_SIZE;
      const destY = OFFSET_Y + explosion.position.y * TILE_SIZE;

      // Frame animée selon la progression de l'explosion, en ticks
      const elapsedTicks = Math.max(0, state.tick - explosion.startedAtTick);
      const progress = Math.min(1, elapsedTicks / EXPLOSION_DURATION_TICKS);
      const frameIdx = Math.min(
        EXPLOSION_FRAMES.length - 1,
        Math.floor(progress * EXPLOSION_FRAMES.length)
      );
      const flameSrc = EXPLOSION_FRAMES[frameIdx];

      // Rendu du sprite de flamme pleine tuile
      this.drawSprite(this.effectsImg, flameSrc, destX, destY, TILE_SIZE, TILE_SIZE);

      // Halo de chaleur lumineux
      const alpha = Math.max(0, 0.25 - progress * 0.2);
      this.ctx.fillStyle = `rgba(255, 180, 0, ${alpha})`;
      this.ctx.fillRect(destX, destY, TILE_SIZE, TILE_SIZE);
    }
  }
}
