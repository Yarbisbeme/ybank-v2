import { describe, expect, it } from 'vitest';
import {
  INSPECT_HOLD_MS,
  INSPECT_MOVE_TOLERANCE_PX,
  initialInspect,
  reduceInspect,
  tiltFromPoint,
  type InspectEvent,
  type InspectState,
} from './card-inspect';

const run = (events: InspectEvent[], from: InspectState = initialInspect) =>
  events.reduce(
    (acc, event) => {
      const result = reduceInspect(acc.state, event);
      return {
        state: result.state,
        effects: [...acc.effects, ...(result.vibrate ? ['vibrate'] : []), ...(result.swallowClick ? ['swallow'] : [])],
      };
    },
    { state: from, effects: [] as string[] },
  );

const touchDown: InspectEvent = { type: 'down', x: 100, y: 100, pointerType: 'touch', reducedMotion: false };

describe('card inspect gesture', () => {
  it('a short tap stays a tap: no inspection, the click goes through', () => {
    const { state, effects } = run([touchDown, { type: 'up' }]);
    expect(state.phase).toBe('idle');
    expect(effects).toEqual([]);
  });

  it(`holding still for ${INSPECT_HOLD_MS}ms enters inspection and vibrates once`, () => {
    const { state, effects } = run([touchDown, { type: 'move', x: 102, y: 101 }, { type: 'hold' }]);
    expect(state).toEqual({ phase: 'inspecting', x: 102, y: 101 });
    expect(effects).toEqual(['vibrate']);
  });

  it('moving past the tolerance before the hold is a swipe, never an inspection', () => {
    const past = 100 + INSPECT_MOVE_TOLERANCE_PX + 1;
    const { state } = run([touchDown, { type: 'move', x: past, y: 100 }, { type: 'hold' }]);
    expect(state.phase).toBe('idle');
  });

  it('while inspecting, the finger position is tracked anywhere on screen', () => {
    const { state } = run([touchDown, { type: 'hold' }, { type: 'move', x: 300, y: 500 }]);
    expect(state).toEqual({ phase: 'inspecting', x: 300, y: 500 });
  });

  it('releasing after inspecting ends it and swallows the click (no account opens)', () => {
    const { state, effects } = run([touchDown, { type: 'hold' }, { type: 'up' }]);
    expect(state.phase).toBe('idle');
    expect(effects).toEqual(['vibrate', 'swallow']);
  });

  it('a system interruption ends the inspection like a release', () => {
    const { state, effects } = run([touchDown, { type: 'hold' }, { type: 'cancel' }]);
    expect(state.phase).toBe('idle');
    expect(effects).toContain('swallow');
  });

  it('only touch inspects: mouse and pen keep the desktop behaviour', () => {
    const { state } = run([{ ...touchDown, pointerType: 'mouse' }, { type: 'hold' }]);
    expect(state.phase).toBe('idle');
  });

  it('with reduced motion there is no inspection', () => {
    const { state } = run([{ ...touchDown, reducedMotion: true }, { type: 'hold' }]);
    expect(state.phase).toBe('idle');
  });
});

describe('tiltFromPoint', () => {
  const rect = { left: 0, top: 0, width: 200, height: 100 };

  it('the centre is flat', () => {
    expect(tiltFromPoint(100, 50, rect)).toEqual({ rotateX: 0, rotateY: 0, x: 0.5, y: 0.5 });
  });

  it('matches the desktop range at the corners (±7° and ±9°)', () => {
    expect(tiltFromPoint(0, 0, rect)).toEqual({ rotateX: 7, rotateY: -9, x: 0, y: 0 });
    expect(tiltFromPoint(200, 100, rect)).toEqual({ rotateX: -7, rotateY: 9, x: 1, y: 1 });
  });

  it('a finger outside the card keeps the strongest tilt instead of overshooting', () => {
    expect(tiltFromPoint(-500, 900, rect)).toEqual({ rotateX: -7, rotateY: -9, x: 0, y: 1 });
  });
});
