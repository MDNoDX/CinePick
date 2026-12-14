import { useId, type ReactNode } from 'react';

/**
 * Inline term with an explanation shown on hover, keyboard focus or tap.
 * The explanation is also exposed to screen readers via aria-describedby.
 */
export function InfoTip({ tip, children, className = '' }: { tip: ReactNode; children: ReactNode; className?: string }) {
  const id = useId();
  return (
    <span
      tabIndex={0}
      aria-describedby={id}
      className={`group/tip relative inline-flex cursor-help items-center underline decoration-dotted decoration-from-font underline-offset-[3px] outline-none focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${className}`}
    >
      {children}
      <span
        role="tooltip"
        id={id}
        className="pointer-events-none invisible absolute bottom-full left-0 z-(--z-popover) mb-2 w-max max-w-[min(18rem,80vw)] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-sans text-xs font-normal leading-snug text-[var(--text-primary)] no-underline opacity-0 shadow-lg transition-opacity duration-150 group-hover/tip:visible group-hover/tip:opacity-100 group-focus/tip:visible group-focus/tip:opacity-100"
      >
        {tip}
      </span>
    </span>
  );
}
