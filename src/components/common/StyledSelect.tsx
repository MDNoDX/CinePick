import { ChevronDown } from 'lucide-react';
import type { SelectHTMLAttributes } from 'react';

interface StyledSelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  wrapperClassName?: string;
}

export function StyledSelect({
  wrapperClassName = '',
  className = '',
  children,
  ...rest
}: StyledSelectProps) {
  return (
    <div
      className={`relative items-center ${/\b(hidden|flex|block|inline-flex)\b/.test(wrapperClassName) ? '' : 'inline-flex'} ${wrapperClassName}`}
    >
      <select
        {...rest}
        className={`appearance-none ${className} !pl-3.5 !pr-11`}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
      />
    </div>
  );
}
