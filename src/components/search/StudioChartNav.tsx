import { useRef, type KeyboardEvent } from 'react';
import { Info } from 'lucide-react';

interface NavOption<T extends string> {
  id: T;
  label: string;
}

interface StudioChartNavProps<S extends string, D extends string> {
  sections: NavOption<S>[];
  activeSection: S;
  onSectionChange: (id: S) => void;
  onSectionIntent?: (id: S) => void;
  sectionAria: string;
  decades: NavOption<D>[];
  activeDecade: D;
  onDecadeChange: (id: D) => void;
  decadeAria: string;
  methodologyNote?: string | null;
  unsupportedLabel?: string;
  unsupported?: string[];
}

/** Moves focus and selection with arrow keys inside a tablist (WAI-ARIA tabs pattern). */
function useRovingTabs<T extends string>(ids: T[], active: T, onChange: (id: T) => void) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const current = ids.indexOf(active);
    let next = -1;
    if (e.key === 'ArrowRight') next = (current + 1) % ids.length;
    else if (e.key === 'ArrowLeft') next = (current - 1 + ids.length) % ids.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = ids.length - 1;
    if (next < 0) return;
    e.preventDefault();
    onChange(ids[next]);
    refs.current[next]?.focus();
  };
  return { refs, onKeyDown };
}

/**
 * Secondary navigation for a rating-provider studio chart. Mirrors the Box Office research
 * controls (segmented sections + decade chips + methodology note) so all studios read alike.
 */
export function StudioChartNav<S extends string, D extends string>({
  sections,
  activeSection,
  onSectionChange,
  onSectionIntent,
  sectionAria,
  decades,
  activeDecade,
  onDecadeChange,
  decadeAria,
  methodologyNote,
  unsupportedLabel,
  unsupported = [],
}: StudioChartNavProps<S, D>) {
  const sectionTabs = useRovingTabs(
    sections.map((s) => s.id),
    activeSection,
    onSectionChange
  );
  const decadeTabs = useRovingTabs(
    decades.map((d) => d.id),
    activeDecade,
    onDecadeChange
  );

  return (
    <div className="cp-surface space-y-3 rounded-xl p-3.5 sm:p-4">
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <div
          role="tablist"
          aria-label={sectionAria}
          className="-mx-1 flex max-w-full items-center gap-1 overflow-x-auto px-1 [scrollbar-width:none] sm:mx-0 sm:px-0"
        >
          <div className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-1">
            {sections.map((section, i) => {
              const active = section.id === activeSection;
              return (
                <button
                  key={section.id}
                  ref={(el) => {
                    sectionTabs.refs.current[i] = el;
                  }}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  tabIndex={active ? 0 : -1}
                  onClick={() => onSectionChange(section.id)}
                  onKeyDown={sectionTabs.onKeyDown}
                  onMouseEnter={() => onSectionIntent?.(section.id)}
                  onFocus={() => onSectionIntent?.(section.id)}
                  className={`min-h-[38px] whitespace-nowrap rounded-lg px-3 py-1 text-xs font-semibold transition-all sm:min-h-[32px] ${
                    active
                      ? 'cp-accent-btn shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {section.label}
                </button>
              );
            })}
          </div>
        </div>

        <div
          role="tablist"
          aria-label={decadeAria}
          className="-mx-1 flex max-w-full items-center gap-1 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0 sm:pb-0"
        >
          {decades.map((decade, i) => {
            const active = decade.id === activeDecade;
            return (
              <button
                key={decade.id}
                ref={(el) => {
                  decadeTabs.refs.current[i] = el;
                }}
                type="button"
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                onClick={() => onDecadeChange(decade.id)}
                onKeyDown={decadeTabs.onKeyDown}
                className={`min-h-[36px] shrink-0 whitespace-nowrap rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors sm:min-h-[30px] ${
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {decade.label}
              </button>
            );
          })}
        </div>
      </div>

      {methodologyNote && (
        <div className="flex items-start gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)]/60 px-3 py-2 text-xs text-[var(--text-secondary)]">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
          <span>{methodologyNote}</span>
        </div>
      )}

      {unsupported.length > 0 && unsupportedLabel && (
        <p className="text-xs text-[var(--text-muted)]">
          {unsupportedLabel}: {unsupported.join(' · ')}
        </p>
      )}
    </div>
  );
}
