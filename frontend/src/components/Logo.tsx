import { useId } from 'react';

/**
 * The Milkar mark: two people linking arms to make an "m" ("milkar" means
 * "together"), with a spark for the occasion. Same artwork as favicon.svg and
 * the app icons.
 *  - variant "color": gradient tile (light backgrounds)
 *  - variant "glass": translucent tile for coloured headers
 */
export function LogoMark({ size = 36, variant = 'color', className = '' }: { size?: number; variant?: 'color' | 'glass'; className?: string }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={`flex-shrink-0 ${className}`} role="img" aria-label="Milkar">
      <defs>
        <linearGradient id={`mg${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#6d28d9" /><stop offset=".6" stopColor="#c026d3" /><stop offset="1" stopColor="#f97316" />
        </linearGradient>
      </defs>
      {variant === 'color'
        ? <rect width="64" height="64" rx="18" fill={`url(#mg${id})`} />
        : <rect x="1" y="1" width="62" height="62" rx="18" fill="rgba(255,255,255,.18)" stroke="rgba(255,255,255,.35)" strokeWidth="2" />}
      <circle cx="20" cy="21" r="5.5" fill="#fff" />
      <circle cx="44" cy="21" r="5.5" fill="#fff" />
      <path d="M12 49V38c0-5.5 4-8.5 8.5-8.5c5 0 8.5 4 11.5 10c3-6 6.5-10 11.5-10c4.5 0 8.5 3 8.5 8.5v11"
        fill="none" stroke="#fff" strokeWidth="6.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M32 9.5l1.6 3.4 3.4 1.6-3.4 1.6L32 19.5l-1.6-3.4-3.4-1.6 3.4-1.6z" fill="#fde68a" />
    </svg>
  );
}

/** Mark + wordmark. `tone` = text colour context. */
export function Logo({ size = 36, tone = 'light', tagline = false }: { size?: number; tone?: 'light' | 'dark'; tagline?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5" data-notranslate>
      <LogoMark size={size} variant={tone === 'light' ? 'glass' : 'color'} />
      <span className="leading-none">
        <span className={`block font-extrabold tracking-tight ${tone === 'light' ? 'text-white' : 'text-gray-900'}`} style={{ fontSize: size * 0.56 }}>
          milkar
        </span>
        {tagline && <span className={`block text-[11px] font-medium mt-1 ${tone === 'light' ? 'text-white/75' : 'text-gray-500'}`}>plan it together</span>}
      </span>
    </span>
  );
}
