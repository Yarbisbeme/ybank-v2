'use client';

/**
 * The month's pace bar, shared by Inicio and Cuentas. The bar is the whole of last month, the
 * fill this month so far and the mark last month at the same day. Once this month goes past the
 * whole of last month, the end of the bar that went past it turns amber (owner approved the
 * Inicio mockup on 2026-12-20), so "you passed it" is seen, not only read.
 * It is drawn already filled: nothing grows when the page opens.
 */
export function PaceTrack({
  testId,
  label,
  fillPct,
  markPct,
  overPct,
}: {
  testId: string;
  label: string;
  fillPct: number;
  markPct: number;
  overPct: number;
}) {
  const inkPct = overPct > 0 ? 100 - overPct : fillPct;
  return (
    <div
      role="img"
      data-testid={testId}
      aria-label={label}
      data-pace-fill={fillPct}
      data-pace-mark={markPct}
      data-pace-over={overPct}
      className="relative flex h-2 w-full gap-0.5 rounded-chip bg-line-strong"
    >
      <div className="h-full rounded-chip bg-ink" style={{ width: `${inkPct}%` }} />
      {overPct > 0 ? (
        <div
          data-testid={`${testId}-over`}
          className="h-full flex-1 rounded-chip bg-pending"
        />
      ) : null}
      <span
        aria-hidden="true"
        className="absolute -top-1 -bottom-1 w-0.5 -translate-x-1/2 rounded-chip bg-ink-2"
        style={{ left: `${markPct}%` }}
      />
    </div>
  );
}
