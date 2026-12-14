import { useId } from 'react';

interface CinePickLogoProps {
  className?: string;
}

export function CinePickLogo({ className = 'h-6 w-6 shrink-0' }: CinePickLogoProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const gradId = `cp-logo-grad-${uid}`;
  const prismId = `cp-logo-prism-${uid}`;

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 32 32"
      className={className}
      fill="none"
    >
      <defs>
        <linearGradient id={gradId} x1="2" y1="3" x2="30" y2="29" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F5B84B" />
          <stop offset="55%" stopColor="#E8823A" />
          <stop offset="100%" stopColor="#D64C66" />
        </linearGradient>
        <linearGradient id={prismId} x1="13" y1="10" x2="24" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFF6E3" />
          <stop offset="100%" stopColor="#F7C266" />
        </linearGradient>
      </defs>
      <rect
        x="2"
        y="2"
        width="28"
        height="28"
        rx="8"
        fill="#111016"
        stroke={`url(#${gradId})`}
        strokeWidth="1.6"
      />
      <path
        d="M20.8 9.6A8.2 8.2 0 1 0 20.8 22.4"
        stroke={`url(#${gradId})`}
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <path
        d="M15 11.4L22.2 16L15 20.6V11.4Z"
        fill={`url(#${prismId})`}
      />
    </svg>
  );
}
