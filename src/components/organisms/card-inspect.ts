/**
 * "Inspect" gesture for cards on touch screens: a short tap stays a tap; holding
 * the card still lifts it to the centre of the screen and the finger tilts it in
 * 3D until it is released. Pure, so every rule is unit-tested; YCard wires it to
 * pointer events and renders the overlay.
 */

/** How long the finger must stay on the card before it lifts. */
export const INSPECT_HOLD_MS = 350;
/** Movement allowed while holding; beyond it the gesture is a swipe of the stack. */
export const INSPECT_MOVE_TOLERANCE_PX = 6;

export type InspectState =
  | { phase: 'idle' }
  | { phase: 'pressing'; startX: number; startY: number; x: number; y: number }
  | { phase: 'inspecting'; x: number; y: number };

export type InspectEvent =
  | { type: 'down'; x: number; y: number; pointerType: string; reducedMotion: boolean }
  | { type: 'move'; x: number; y: number }
  | { type: 'hold' }
  | { type: 'up' }
  | { type: 'cancel' };

export interface InspectResult {
  state: InspectState;
  /** Entered inspection: confirm with a short vibration where supported. */
  vibrate?: boolean;
  /** Left inspection: the click that follows the release must not open anything. */
  swallowClick?: boolean;
}

export const initialInspect: InspectState = { phase: 'idle' };

const idle = (): InspectState => ({ phase: 'idle' });

export function reduceInspect(state: InspectState, event: InspectEvent): InspectResult {
  switch (event.type) {
    case 'down':
      if (event.pointerType !== 'touch' || event.reducedMotion) {
        return { state: idle() };
      }
      return {
        state: { phase: 'pressing', startX: event.x, startY: event.y, x: event.x, y: event.y },
      };

    case 'move':
      if (state.phase === 'pressing') {
        const moved = Math.hypot(event.x - state.startX, event.y - state.startY);
        return moved > INSPECT_MOVE_TOLERANCE_PX
          ? { state: idle() }
          : { state: { ...state, x: event.x, y: event.y } };
      }
      if (state.phase === 'inspecting') {
        return { state: { phase: 'inspecting', x: event.x, y: event.y } };
      }
      return { state };

    case 'hold':
      return state.phase === 'pressing'
        ? { state: { phase: 'inspecting', x: state.x, y: state.y }, vibrate: true }
        : { state };

    case 'up':
    case 'cancel':
      return state.phase === 'inspecting'
        ? { state: idle(), swallowClick: true }
        : { state: idle() };
  }
}

/** Desktop hover range: ±7° around X and ±9° around Y. */
const MAX_ROTATE_X = 7;
const MAX_ROTATE_Y = 9;

/** Tilt (and sheen position) for a pointer at (x, y) over a card's rect. */
export function tiltFromPoint(
  x: number,
  y: number,
  rect: { left: number; top: number; width: number; height: number },
): { rotateX: number; rotateY: number; x: number; y: number } {
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  const nx = rect.width > 0 ? clamp((x - rect.left) / rect.width) : 0.5;
  const ny = rect.height > 0 ? clamp((y - rect.top) / rect.height) : 0.5;
  // `+ 0` turns -0 into 0 so a centred pointer reads as flat.
  const round = (v: number) => Math.round(v * 10) / 10 + 0;
  return {
    rotateX: round((0.5 - ny) * 2 * MAX_ROTATE_X),
    rotateY: round((nx - 0.5) * 2 * MAX_ROTATE_Y),
    x: nx,
    y: ny,
  };
}
