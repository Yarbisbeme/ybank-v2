/**
 * "Inspect" gesture for cards on touch screens. A short tap stays a tap; holding
 * the card still lifts it to the centre of the screen, where it stays after the
 * finger is released. Dragging a finger tilts it in 3D (relative to where the
 * drag started, so a short drag is enough); a tap anywhere puts it back.
 * Pure, so every rule is unit-tested; YCard wires it to pointer events.
 */

/** How long the finger must stay on the card before it lifts. */
export const INSPECT_HOLD_MS = 350;
/** Movement allowed for a hold or a tap; beyond it the gesture is a drag. */
export const INSPECT_MOVE_TOLERANCE_PX = 6;
/**
 * Drag distance that reaches the strongest tilt. Long enough that the card
 * turns in proportion to the finger instead of snapping to its limits.
 */
export const INSPECT_TILT_RANGE_PX = 140;
/**
 * Time constant of the smoothing between the finger and the card: after this
 * long the card has covered ~63% of the remaining way. Short enough to feel
 * attached to the finger, long enough to remove the jitter of raw touch input.
 */
const TILT_SMOOTHING_MS = 70;
/** Close enough to call it there, so the animation can stop. */
const TILT_SETTLE = 0.002;

/** Tilt as a normalised point over the card: (0.5, 0.5) is flat, 0 or 1 an edge. */
export interface TiltPoint {
  x: number;
  y: number;
}

/** A finger down while the card is open. */
interface Drag {
  startX: number;
  startY: number;
  /** Tilt when this drag started: the drag adds to it. */
  base: TiltPoint;
  moved: boolean;
  /** The finger that lifted the card: releasing it must not close it. */
  fromLift: boolean;
}

export type InspectState =
  | { phase: 'idle' }
  | { phase: 'pressing'; startX: number; startY: number; x: number; y: number }
  | { phase: 'open'; tilt: TiltPoint; drag: Drag | null };

export type InspectEvent =
  | { type: 'down'; x: number; y: number; pointerType: string; reducedMotion: boolean }
  | { type: 'move'; x: number; y: number }
  | { type: 'hold' }
  | { type: 'up' }
  | { type: 'cancel' };

export interface InspectResult {
  state: InspectState;
  /** The card lifted: confirm with a short vibration where supported. */
  vibrate?: boolean;
  /** The click that follows this release must not reach what is under it. */
  swallowClick?: boolean;
}

export const initialInspect: InspectState = { phase: 'idle' };

const FLAT: TiltPoint = { x: 0.5, y: 0.5 };
const idle = (): InspectState => ({ phase: 'idle' });
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const distance = (x1: number, y1: number, x2: number, y2: number) => Math.hypot(x2 - x1, y2 - y1);

/**
 * One animation frame of the card catching up with the finger (exponential
 * smoothing, so it is frame-rate independent and never overshoots).
 */
export function approachTilt(current: TiltPoint, target: TiltPoint, dtMs: number): TiltPoint {
  const k = 1 - Math.exp(-Math.max(0, dtMs) / TILT_SMOOTHING_MS);
  const step = (from: number, to: number) => {
    const next = from + (to - from) * k;
    return Math.abs(to - next) < TILT_SETTLE ? to : next;
  };
  return { x: step(current.x, target.x), y: step(current.y, target.y) };
}

/** The tilt a drag gives: its offset over twice the range, added to where it started. */
export function tiltFromDrag(base: TiltPoint, dx: number, dy: number): TiltPoint {
  const span = INSPECT_TILT_RANGE_PX * 2;
  return { x: clamp01(base.x + dx / span), y: clamp01(base.y + dy / span) };
}

export function reduceInspect(state: InspectState, event: InspectEvent): InspectResult {
  switch (event.type) {
    case 'down':
      if (state.phase === 'open') {
        return {
          state: {
            ...state,
            drag: { startX: event.x, startY: event.y, base: state.tilt, moved: false, fromLift: false },
          },
        };
      }
      if (event.pointerType !== 'touch' || event.reducedMotion) {
        return { state: idle() };
      }
      return {
        state: { phase: 'pressing', startX: event.x, startY: event.y, x: event.x, y: event.y },
      };

    case 'move':
      if (state.phase === 'pressing') {
        return distance(state.startX, state.startY, event.x, event.y) > INSPECT_MOVE_TOLERANCE_PX
          ? { state: idle() }
          : { state: { ...state, x: event.x, y: event.y } };
      }
      if (state.phase === 'open' && state.drag) {
        const { drag } = state;
        const dx = event.x - drag.startX;
        const dy = event.y - drag.startY;
        return {
          state: {
            ...state,
            tilt: tiltFromDrag(drag.base, dx, dy),
            drag: {
              ...drag,
              moved: drag.moved || distance(0, 0, dx, dy) > INSPECT_MOVE_TOLERANCE_PX,
            },
          },
        };
      }
      return { state };

    case 'hold':
      if (state.phase !== 'pressing') {
        return { state };
      }
      return {
        state: {
          phase: 'open',
          tilt: FLAT,
          drag: { startX: state.x, startY: state.y, base: FLAT, moved: false, fromLift: true },
        },
        vibrate: true,
      };

    case 'up':
      if (state.phase === 'open' && state.drag) {
        // A tap anywhere closes it; a drag, or the release of the lifting finger, keeps it.
        const keepOpen = state.drag.fromLift || state.drag.moved;
        return keepOpen
          ? { state: { ...state, drag: null }, swallowClick: state.drag.fromLift }
          : { state: idle(), swallowClick: true };
      }
      return { state: idle() };

    case 'cancel':
      return state.phase === 'open'
        ? { state: idle(), swallowClick: true }
        : { state: idle() };
  }
}
