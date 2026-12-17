/**
 * A card filling with its own colour like a liquid, and emptying when that is undone.
 *
 * The card is the container. A liquid in a box sways in the box's own shapes: cosines with a crest
 * or a trough at each wall. Each shape swings at its real speed and the short ones die first, which
 * keeps the surface round; they add no volume, so the fill level stays honest. (A channel-flow model
 * was tried and drew vertical fronts: "square water".)
 *
 * Pure: no DOM. Heights are shares of the card height, 0 at the bottom and 1 at the top edge.
 */

export const LIQUID_MATERIALS = ['water', 'ink', 'honey'] as const;
export type LiquidMaterial = (typeof LIQUID_MATERIALS)[number];

/** Pull back to level, thickness (drag, and extra drag on short waves) and height of the swell. */
const MATERIALS: Record<LiquidMaterial, { pull: number; drag: number; thick: number; swell: number }> = {
  water: { pull: 24, drag: 0.5, thick: 0.012, swell: 0.31 },
  ink: { pull: 17, drag: 0.8, thick: 0.026, swell: 0.27 },
  // One slow, thick hump: it must look heavy, not like a weaker wave.
  honey: { pull: 8, drag: 1.5, thick: 0.1, swell: 0.26 },
};

const CARD_RATIO = 1 / 1.586; // card height in card widths (aspect-iso-card)
const SHAPES = 7;
const HZ = 240;
const POINTS = 64;

const FILL_SECONDS = 1.8;
const EMPTY = -0.05;
/** Above the top edge, so the last thing seen is a soft curve leaving, never a flat line. */
const FULL = 1.22;
/** An undo of a full card starts here: just above the edge, so it answers at once. */
const BRIM = 1.08;
const DRAINED = -0.1;

export interface LiquidRun {
  material: LiquidMaterial;
  toward: 'full' | 'empty';
  /** Seconds. */
  duration: number;
  /** Mean height of the liquid at a moment of this run. */
  levelAt: (t: number) => number;
  /** Height of each shape, and how fast it moves, for every simulated frame. */
  sway: Float64Array[];
  speed: Float64Array[];
  /** What the card was doing when this run took over. */
  before?: LiquidMoment;
}

export interface LiquidMoment {
  run: LiquidRun;
  t: number;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => {
  const p = clamp01(x);
  return p * p * p * (p * (p * 6 - 15) + 10);
};
/** A push that rises and lets go softly. */
const push = (t: number, from: number, long: number) =>
  t > from && t < from + long ? Math.sin((Math.PI * (t - from)) / long) ** 2 : 0;

const frameAt = (run: LiquidRun, t: number) => Math.min(run.sway.length - 1, Math.max(0, Math.round(t * HZ)));

/** How much each shape is moved by the corner the liquid comes in and goes out by (bottom left). */
const CORNER = Float64Array.from({ length: SHAPES }, (_, i) => {
  const k = (i + 1) * Math.PI;
  return k * Math.cos(k * 0.08) * Math.exp(-((k * 0.135) ** 2) / 2);
});

function simulate(
  material: LiquidMaterial,
  duration: number,
  levelAt: (t: number) => number,
  force: (t: number) => number,
  extraDrag: number,
  before?: LiquidMoment,
) {
  const m = MATERIALS[material];
  const height = before ? Float64Array.from(before.run.sway[frameAt(before.run, before.t)]) : new Float64Array(SHAPES);
  const velocity = before ? Float64Array.from(before.run.speed[frameAt(before.run, before.t)]) : new Float64Array(SHAPES);
  const sway: Float64Array[] = [];
  const speed: Float64Array[] = [];
  for (let f = 0; f <= Math.round(duration * HZ); f++) {
    sway.push(Float64Array.from(height));
    speed.push(Float64Array.from(velocity));
    const t = f / HZ;
    const depth = Math.max(0.03, levelAt(t) * CARD_RATIO);
    const pressure = force(t);
    for (let i = 0; i < SHAPES; i++) {
      const k = (i + 1) * Math.PI;
      const stiffness = m.pull * k * Math.tanh(k * depth);
      const drag = 2 * (m.drag + extraDrag + m.thick * k * k);
      velocity[i] += (pressure * CORNER[i] - stiffness * height[i] - drag * velocity[i]) / HZ;
      height[i] += velocity[i] / HZ;
    }
  }
  return { sway, speed };
}

/** Two soft pushes from below, the second weaker, like a heartbeat. */
const heartbeat = (t: number) => push(t, 0.08, 0.44) + 0.6 * push(t, 0.66, 0.4);
const fillLevel = (start: number, duration: number) => (t: number) =>
  start + (FULL - start) * (0.25 * smooth(t / duration) + 0.75 * clamp01(t / duration));

const strengths = new Map<LiquidMaterial, number>();
/** How hard to push so that the swell of this liquid is as tall as it should be. */
function strengthOf(material: LiquidMaterial): number {
  const known = strengths.get(material);
  if (known !== undefined) return known;
  const { sway } = simulate(material, FILL_SECONDS, fillLevel(EMPTY, FILL_SECONDS), heartbeat, 0);
  let peak = 0;
  for (const shapes of sway) {
    for (let j = 0; j <= 20; j++) {
      let up = 0;
      for (let i = 0; i < SHAPES; i++) up += shapes[i] * Math.cos(((i + 1) * Math.PI * j) / 20);
      peak = Math.max(peak, Math.abs(up));
    }
  }
  const strength = (MATERIALS[material].swell * CARD_RATIO) / peak;
  strengths.set(material, strength);
  return strength;
}

/** Seconds a full card takes to empty (the run towards 'empty' from the brim). */
export const DRAIN_SECONDS = 0.45 + 0.5 * BRIM;

/**
 * The motion towards a full or an empty card. With `before` it goes on from that surface, keeping
 * its sway, so undoing half-way (or an undo that could not be saved) never cuts the movement.
 */
export function createLiquidRun(material: LiquidMaterial, toward: 'full' | 'empty', before?: LiquidMoment): LiquidRun {
  if (toward === 'full') {
    const start = before ? Math.max(EMPTY, before.run.levelAt(before.t)) : EMPTY;
    const missing = clamp01((FULL - start) / (FULL - EMPTY));
    const duration = FILL_SECONDS * (0.35 + 0.65 * missing);
    const levelAt = fillLevel(start, duration);
    const strength = strengthOf(material) * missing;
    const pace = FILL_SECONDS / duration;
    const parts = simulate(material, duration, levelAt, (t) => strength * heartbeat(t * pace), 0, before);
    return { material, toward, duration, levelAt, before, ...parts };
  }

  const start = Math.min(BRIM, before ? before.run.levelAt(before.t) : BRIM);
  // Quicker than filling: undoing corrects something, it is not a celebration.
  const duration = 0.45 + 0.5 * Math.max(0, start);
  const levelAt = (t: number) => {
    const p = clamp01(t / duration);
    // Eases in, falls fast, and the last of it lingers.
    const gone = p < 0.25 ? 4 * p * p : 1 - (4 / 3) * (1 - p) ** 2;
    return start - (start - DRAINED) * clamp01(gone);
  };
  const strength = MATERIALS[material].swell * 5.2;
  const parts = simulate(material, duration, levelAt, (t) => -strength * push(t, 0, duration * 0.6), 1.2, before);
  return { material, toward, duration, levelAt, before, ...parts };
}

/** The sway at a moment; just before this run began, it is what the card was doing then. */
function swayAt(run: LiquidRun, t: number): Float64Array {
  if (t < 0 && run.before) return swayAt(run.before.run, run.before.t + t);
  return run.sway[frameAt(run, t)];
}

/** The top of the liquid, left to right, in pixels of a W × H card (y grows downwards). */
export function liquidSurface(run: LiquidRun, t: number, W: number, H: number, lag = 0, rise = 0): [number, number][] {
  const shapes = swayAt(run, t - lag);
  const level = run.levelAt(t) + rise;
  const room = 1 - Math.exp(-Math.max(0, level) / 0.16); // a shallow film cannot carry a tall swell
  return Array.from({ length: POINTS + 1 }, (_, j): [number, number] => {
    const x = j / POINTS;
    let up = 0;
    let side = 0;
    for (let i = 0; i < SHAPES; i++) {
      const k = (i + 1) * Math.PI;
      up += shapes[i] * Math.cos(k * x);
      side -= shapes[i] * Math.sin(k * x); // it gathers under a crest: narrow crests, wide troughs
    }
    const cling = 0.022 * (Math.exp(-x / 0.035) + Math.exp(-(1 - x) / 0.035)) * room; // climbs the walls a little
    return [(x + side * room) * W, H * (1 - level - cling) - up * room * W];
  });
}

/**
 * CSS clip-path showing the liquid. 'back' is its far edge seen through it: the same sway a moment
 * later, which gives it thickness.
 */
export function liquidClipPath(run: LiquidRun, t: number, W: number, H: number, layer: 'front' | 'back'): string {
  return surfaceClipPath(layer === 'front' ? liquidSurface(run, t, W, H) : liquidSurface(run, t, W, H, 0.085, 0.035), W, H);
}

/**
 * The same liquid at rest in a busy button: it sways at a third of the height and never rises,
 * because nobody knows how much is left. Starts level.
 */
export function restingSurface(t: number, W: number, H: number): [number, number][] {
  // A wide button holds more waves, so they stay about as long as they are in a card.
  const shape = Math.min(5, Math.max(1, Math.round(W / H / 2)));
  return Array.from({ length: POINTS + 1 }, (_, j): [number, number] => {
    const x = j / POINTS;
    const up =
      0.15 * Math.sin(3.6 * t) * Math.cos(shape * Math.PI * x) +
      0.07 * Math.sin(4.9 * t) * Math.cos((shape + 1) * Math.PI * x);
    return [x * W, H * (1 - 0.34 - up)];
  });
}

/** CSS clip-path of everything under a surface. */
export function surfaceClipPath(points: [number, number][], W: number, H: number): string {
  const at = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`;
  const last = points.length - 1;
  let d = `M -2 ${H + 4} L ${at(-2, points[0][1])} L ${at(...points[0])}`;
  for (let i = 0; i < last; i++) {
    const a = points[Math.max(0, i - 1)];
    const b = points[i];
    const c = points[i + 1];
    const e = points[Math.min(last, i + 2)];
    d += ` C ${at(b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6)} ${at(c[0] - (e[0] - b[0]) / 6, c[1] - (e[1] - b[1]) / 6)} ${at(...c)}`;
  }
  return `path('${d} L ${at(W + 2, points[last][1])} L ${W + 2} ${H + 4} Z')`;
}

/**
 * The new theme rising over the screen like ink: one clip-path per frame for a W × H screen, to be
 * played over the run's duration. Always ink (owner's decision): the theme is the app's, not a card's.
 */
export function themeLiquidFrames(W: number, H: number, fps = 30): { frames: string[]; duration: number } {
  const run = createLiquidRun('ink', 'full');
  const count = Math.ceil(run.duration * fps);
  const frames = Array.from({ length: count + 1 }, (_, i) => liquidClipPath(run, (i / count) * run.duration, W, H, 'front'));
  return { frames, duration: run.duration };
}

/**
 * Which liquid a card fills with: by chance, never the one just seen. It means nothing (all take as
 * long and end the same); it only keeps the moment alive.
 */
export function pickLiquidMaterial(last: LiquidMaterial | null, random: () => number = Math.random): LiquidMaterial {
  const options = LIQUID_MATERIALS.filter((material) => material !== last);
  return options[Math.min(options.length - 1, Math.floor(random() * options.length))];
}

let lastMaterial: LiquidMaterial | null = null;
/** The next one in this visit, different from the last wherever it was seen. */
export function nextLiquidMaterial(): LiquidMaterial {
  lastMaterial = pickLiquidMaterial(lastMaterial);
  return lastMaterial;
}
