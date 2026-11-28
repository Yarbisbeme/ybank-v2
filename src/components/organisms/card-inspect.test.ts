import { describe, expect, it } from 'vitest';
import {
  approachTilt,
  INSPECT_HOLD_MS,
  INSPECT_MOVE_TOLERANCE_PX,
  INSPECT_TILT_RANGE_PX,
  initialInspect,
  reduceInspect,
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

const touchDown = (x = 100, y = 100): InspectEvent => ({
  type: 'down',
  x,
  y,
  pointerType: 'touch',
  reducedMotion: false,
});
const tiltOf = (state: InspectState) => (state.phase === 'open' ? state.tilt : null);

/** Lifted and released: the card waits in the centre for the next touch. */
const opened = run([touchDown(), { type: 'hold' }, { type: 'up' }]).state;

describe('card inspect gesture: lifting', () => {
  it('a short tap stays a tap: no inspection, the click goes through', () => {
    const { state, effects } = run([touchDown(), { type: 'up' }]);
    expect(state.phase).toBe('idle');
    expect(effects).toEqual([]);
  });

  it(`holding still for ${INSPECT_HOLD_MS}ms lifts the card, flat, and vibrates once`, () => {
    const { state, effects } = run([touchDown(), { type: 'move', x: 102, y: 101 }, { type: 'hold' }]);
    expect(state.phase).toBe('open');
    expect(tiltOf(state)).toEqual({ x: 0.5, y: 0.5 });
    expect(effects).toEqual(['vibrate']);
  });

  it('moving past the tolerance before the hold is a swipe, never an inspection', () => {
    const past = 100 + INSPECT_MOVE_TOLERANCE_PX + 1;
    const { state } = run([touchDown(), { type: 'move', x: past, y: 100 }, { type: 'hold' }]);
    expect(state.phase).toBe('idle');
  });

  it('only touch inspects: mouse and pen keep the desktop behaviour', () => {
    const { state } = run([{ ...touchDown(), pointerType: 'mouse' } as InspectEvent, { type: 'hold' }]);
    expect(state.phase).toBe('idle');
  });

  it('with reduced motion there is no inspection', () => {
    const { state } = run([{ ...touchDown(), reducedMotion: true } as InspectEvent, { type: 'hold' }]);
    expect(state.phase).toBe('idle');
  });
});

describe('card inspect gesture: while lifted', () => {
  it('the finger that lifted it tilts it with a short drag, relative to where it was', () => {
    const { state } = run([
      touchDown(100, 100),
      { type: 'hold' },
      { type: 'move', x: 100 + INSPECT_TILT_RANGE_PX, y: 100 - INSPECT_TILT_RANGE_PX },
    ]);
    // A full range drag reaches the strongest tilt (the edge of the card).
    expect(tiltOf(state)).toEqual({ x: 1, y: 0 });
  });

  it('dragging further never overshoots the strongest tilt', () => {
    const { state } = run([touchDown(), { type: 'hold' }, { type: 'move', x: 900, y: 900 }]);
    expect(tiltOf(state)).toEqual({ x: 1, y: 1 });
  });

  it('releasing the finger that lifted it keeps the card up, tilt included, and swallows its click', () => {
    const half = INSPECT_TILT_RANGE_PX / 2;
    const { state, effects } = run([
      touchDown(100, 100),
      { type: 'hold' },
      { type: 'move', x: 100 + half, y: 100 },
      { type: 'up' },
    ]);
    expect(state.phase).toBe('open');
    expect(tiltOf(state)).toEqual({ x: 0.75, y: 0.5 });
    expect(effects).toContain('swallow');
  });

  it('a new drag tilts again from where the card was left, without closing it', () => {
    const half = INSPECT_TILT_RANGE_PX / 2;
    const { state } = run(
      [touchDown(10, 10), { type: 'move', x: 10 - half, y: 10 + half }, { type: 'up' }],
      opened,
    );
    expect(state.phase).toBe('open');
    expect(tiltOf(state)).toEqual({ x: 0.25, y: 0.75 });
  });

  it('a tap, on the card or outside it, closes the inspection', () => {
    const { state, effects } = run([touchDown(300, 700), { type: 'up' }], opened);
    expect(state.phase).toBe('idle');
    expect(effects).toEqual(['swallow']);
  });

  it('a tiny wobble during the tap still counts as a tap', () => {
    const { state } = run([touchDown(300, 700), { type: 'move', x: 303, y: 702 }, { type: 'up' }], opened);
    expect(state.phase).toBe('idle');
  });

  it('a system interruption closes it', () => {
    const { state } = run([touchDown(), { type: 'hold' }, { type: 'cancel' }]);
    expect(state.phase).toBe('idle');
  });
});

describe('approachTilt (smoothing between finger and card)', () => {
  const flat = { x: 0.5, y: 0.5 }
  const edge = { x: 1, y: 0.5 }

  it('one frame moves part of the way: the card follows, it does not jump', () => {
    const next = approachTilt(flat, edge, 16)
    expect(next.x).toBeGreaterThan(0.5)
    expect(next.x).toBeLessThan(0.8)
  })

  it('a longer frame moves further (smooth at any frame rate)', () => {
    expect(approachTilt(flat, edge, 32).x).toBeGreaterThan(approachTilt(flat, edge, 16).x)
  })

  it('never overshoots the finger, even after a long pause', () => {
    expect(approachTilt(flat, edge, 5000)).toEqual(edge)
  })

  it('settles exactly on the target instead of creeping forever', () => {
    let current = flat
    for (let i = 0; i < 120; i++) current = approachTilt(current, edge, 16)
    expect(current).toEqual(edge)
  })
})
