import type { CardMarkPattern } from './card-mark';

/**
 * A card's pattern redrawn for a 22 × 15 mark (owner approved 2026-12-21). The card's own drawing,
 * scaled down, turns to grain at this size, so each shape keeps only what still reads: one tilted
 * block for geometric, a few stripes, a 4 × 3 grid of dots, three arcs in the corner, one wave,
 * a two-by-three mesh. The mark clips it to its rounded corners.
 */
export function MarkPattern({ pattern }: { pattern: CardMarkPattern }) {
  const { shape, ink, opacity } = pattern;
  return (
    <svg
      aria-hidden
      data-testid="move-row-mark-pattern"
      data-shape={shape}
      viewBox="0 0 22 15"
      className="pointer-events-none absolute inset-0 h-full w-full"
      style={{ color: ink, opacity }}
    >
      {shape === 'geo' ? (
        <rect x="11" y="-8.25" width="16.5" height="16.5" rx="1.8" fill="currentColor" transform="rotate(30 11 -8.25)" />
      ) : null}
      {shape === 'lines' ? (
        <g stroke="currentColor" strokeWidth="1">
          {[-6, 0, 6, 12, 18, 24].map((x) => (
            <line key={x} x1={x} y1="15" x2={x + 7} y2="0" />
          ))}
        </g>
      ) : null}
      {shape === 'dots' ? (
        <g fill="currentColor">
          {[3, 8.3, 13.6, 18.9].flatMap((cx) =>
            [3, 7.5, 12].map((cy) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="0.95" />),
          )}
        </g>
      ) : null}
      {shape === 'curve' ? (
        <g fill="none" stroke="currentColor" strokeWidth="1">
          {[9, 14.25, 19.5].map((r) => (
            <circle key={r} cx="23.1" cy="18.75" r={r} />
          ))}
        </g>
      ) : null}
      {shape === 'waves' ? <path d="M0 9.3 Q5.5 6 11 9.3 T22 9.3 V15 H0Z" fill="currentColor" /> : null}
      {shape === 'malla' ? (
        <path d="M7.33 0V15M14.67 0V15M0 7.5H22" fill="none" stroke="currentColor" strokeWidth="1" />
      ) : null}
    </svg>
  );
}
