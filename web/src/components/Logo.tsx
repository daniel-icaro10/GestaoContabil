import { useId } from 'react';

/** Marca do sistema: barras ascendentes (comparação de regimes) com um destaque dourado. */
export function LogoMark({ size = 32, className }: { size?: number; className?: string }) {
  const id = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="8" y1="4" x2="58" y2="62" gradientUnits="userSpaceOnUse">
          <stop stopColor="#6366F1" />
          <stop offset="1" stopColor="#3730A3" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill={`url(#${id})`} />
      <rect x="13" y="38" width="11" height="12" rx="3" fill="#fff" fillOpacity=".5" />
      <rect x="26.5" y="29" width="11" height="21" rx="3" fill="#fff" fillOpacity=".78" />
      <rect x="40" y="19" width="11" height="31" rx="3" fill="#fff" />
      <circle cx="45.5" cy="11.5" r="3.5" fill="#FBBF24" />
    </svg>
  );
}
