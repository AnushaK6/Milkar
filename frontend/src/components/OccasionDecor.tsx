import { themeOf } from '../lib/themes';

// Where the occasion's glyphs sit across a header (percentages keep them
// spread out at any width).
const SPOTS = [
  { l: '6%', t: '22%', s: 13, r: -12 },
  { l: '24%', t: '68%', s: 18, r: 8 },
  { l: '42%', t: '16%', s: 11, r: 15 },
  { l: '58%', t: '62%', s: 16, r: -6 },
  { l: '74%', t: '20%', s: 14, r: 10 },
  { l: '90%', t: '52%', s: 12, r: -14 },
];

/**
 * Purely decorative layer for a `.festive-header`: the occasion's motif
 * scattered across it, plus a big faded emoji in the corner. Clipped to the
 * header's rounded shape; never catches clicks.
 */
export function OccasionDecor({ theme, watermark = true, className = 'inset-0' }: { theme?: string; watermark?: boolean; className?: string }) {
  const th = themeOf(theme);
  return (
    <div aria-hidden data-notranslate className={`occasion-decor pointer-events-none select-none absolute overflow-hidden ${className}`} style={{ borderRadius: 'inherit' }}>
      {SPOTS.map((p, i) => (
        <span key={i} className="absolute text-white opacity-25 leading-none" style={{ left: p.l, top: p.t, fontSize: p.s, transform: `rotate(${p.r}deg)` }}>
          {th.motif[i % th.motif.length]}
        </span>
      ))}
      {watermark && (
        <span className="absolute -right-4 -bottom-10 leading-none opacity-[.16] rotate-12" style={{ fontSize: 150 }}>{th.emoji}</span>
      )}
    </div>
  );
}
