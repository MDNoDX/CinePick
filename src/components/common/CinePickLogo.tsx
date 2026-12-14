import { useId } from 'react';

interface CinePickLogoProps {
  className?: string;
}

/** CinePick mark: a cinema ticket (Cine) carrying a check (Pick). */
export const CINEPICK_TICKET_PATH =
  'M5 6h22a2 2 0 0 1 2 2v4.2a3.8 3.8 0 0 0 0 7.6V24a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4.2a3.8 3.8 0 0 0 0-7.6V8a2 2 0 0 1 2-2Z';
export const CINEPICK_CHECK_PATH = 'M10.5 16.2l3.6 3.6 7.4-7.6';

export function CinePickLogo({ className = 'h-6 w-6 shrink-0' }: CinePickLogoProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const gradId = `cp-logo-grad-${uid}`;
  return (
    <svg aria-hidden="true" viewBox="0 0 32 32" className={className} fill="none">
      <defs>
        <linearGradient id={gradId} x1="3" y1="6" x2="29" y2="26" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#FFB547" />
          <stop offset="0.55" stopColor="#F2703F" />
          <stop offset="1" stopColor="#D9416B" />
        </linearGradient>
      </defs>
      <path d={CINEPICK_TICKET_PATH} fill={`url(#${gradId})`} />
      <path
        d={CINEPICK_CHECK_PATH}
        stroke="#fff"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
