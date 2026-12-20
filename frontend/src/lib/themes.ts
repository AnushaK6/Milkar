import { useLayoutEffect } from 'react';

// Occasion themes. Milkar is for any get-together — birthdays, weddings, New
// Year, Christmas, festivals, community drives — so the look follows the event
// instead of one festival. The app chrome itself stays neutral (cobalt/coral);
// opening an event re-skins every page inside it (see useOccasion below).

export interface Theme {
  key: string;
  label: string;
  emoji: string;
  /** Header / cover gradient (CSS) */
  gradient: string;
  /** Small decorative glyphs scattered on covers */
  motif: string[];
  /** Main colour: buttons, links, active tabs (the "600" shade) */
  primary: string;
  /** Second colour: gradient ends, badges (the "500" shade) */
  accent: string;
  /** Page background tint */
  bg: string;
  /** Heading typeface */
  font: 'bold' | 'elegant' | 'playful';
  /** Faint background pattern (CSS url(), used as a mask in the theme colour) */
  pattern: string;
  /** One-line mood shown in the event header */
  tagline: string;
}

// ── Background patterns ─────────────────────────────────────────────────────
// Drawn in black and used as a mask, so they take the occasion's colour.
const svg = (body: string, size = 150) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${size}' height='${size}' viewBox='0 0 ${size} ${size}'>${body}</svg>`)}")`;
const at = (x: number, y: number, shape: string, rot = 0, s = 1) =>
  `<g transform='translate(${x} ${y}) rotate(${rot}) scale(${s})'>${shape}</g>`;

const SPARKLE = `<path d='M0-10Q0 0 10 0Q0 0 0 10Q0 0-10 0Q0 0 0-10Z'/>`;
const DOT = `<circle r='2'/>`;
const STAR = `<polygon points='0,-10 2.35,-3.24 9.51,-3.09 3.8,1.24 5.88,8.09 0,4 -5.88,8.09 -3.8,1.24 -9.51,-3.09 -2.35,-3.24'/>`;
const HEART = `<path d='M0 7C-9 1-11-4-6.5-7.5C-3.5-9.5 0-7.5 0-4.5C0-7.5 3.5-9.5 6.5-7.5C11-4 9 1 0 7Z'/>`;
const BALLOON = `<ellipse cy='-4' rx='7' ry='9'/><path d='M-2 5L2 5L0 7.5Z'/><path d='M0 7.5q4 6 0 12' fill='none' stroke='black' stroke-width='1.3'/>`;
const FLOWER = `<g><circle cx='0' cy='-5' r='3.6'/><circle cx='4.8' cy='-1.5' r='3.6'/><circle cx='3' cy='4' r='3.6'/><circle cx='-3' cy='4' r='3.6'/><circle cx='-4.8' cy='-1.5' r='3.6'/></g>`;
const RINGS = `<g fill='none' stroke='black' stroke-width='1.8'><circle cx='-3.5' r='6'/><circle cx='3.5' r='6'/></g>`;
const SNOW = `<g stroke='black' stroke-width='1.6' stroke-linecap='round' fill='none'><path d='M0-10V10M-8.7-5L8.7 5M-8.7 5L8.7-5'/><path d='M-2.6-7.6L0-5 2.6-7.6M-2.6 7.6L0 5 2.6 7.6'/></g>`;
const BURST = `<g stroke='black' stroke-width='1.6' stroke-linecap='round'><path d='M0-4V-10M0 4V10M-4 0H-10M4 0H10M-2.8-2.8L-7-7M2.8 2.8L7 7M-2.8 2.8L-7 7M2.8-2.8L7-7'/></g>`;
const FLAME = `<path d='M0-11C4-5 5-1 0 3C-5-1-4-5 0-11Z'/><path d='M-9 4Q0 13 9 4Z'/>`;
const RING = `<circle r='5.5' fill='none' stroke='black' stroke-width='2'/>`;
const PLUS = `<path d='M-5.5 0H5.5M0-5.5V5.5' stroke='black' stroke-width='2.6' stroke-linecap='round'/>`;
const CHEVRON = `<path d='M-6-4L0 2L6-4' fill='none' stroke='black' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'/>`;

const scatter = (a: string, b: string, c: string = DOT) => svg(
  at(22, 26, a, -12) + at(98, 18, c) + at(122, 70, b, 14, 0.9) + at(62, 82, c, 0, 1.2)
  + at(28, 116, b, 8, 0.8) + at(96, 128, a, 20, 0.85) + at(140, 128, c),
);

export const THEMES: Theme[] = [
  { key: 'celebration', label: 'Celebration', emoji: '🎉', gradient: 'linear-gradient(125deg,#6d28d9 0%,#db2777 55%,#f97316 100%)', motif: ['✦', '•', '✧'],
    primary: '#6d28d9', accent: '#ec4899', bg: '#faf7ff', font: 'bold', pattern: scatter(SPARKLE, STAR), tagline: "Let's make it a good one" },
  { key: 'birthday', label: 'Birthday', emoji: '🎂', gradient: 'linear-gradient(125deg,#be185d 0%,#ec4899 50%,#ea580c 100%)', motif: ['🎈', '✦', '•'],
    primary: '#d6336c', accent: '#f76707', bg: '#fff6fa', font: 'playful', pattern: scatter(BALLOON, SPARKLE), tagline: 'Make a wish ✨' },
  { key: 'wedding', label: 'Wedding', emoji: '💍', gradient: 'linear-gradient(125deg,#5c0f2e 0%,#8b1e3f 45%,#c2851b 100%)', motif: ['❀', '✦', '•'],
    primary: '#8b1e3f', accent: '#c2851b', bg: '#fdf8f2', font: 'elegant', pattern: scatter(FLOWER, RINGS, HEART), tagline: 'Two families, one plan' },
  { key: 'newyear', label: 'New Year', emoji: '🎆', gradient: 'linear-gradient(125deg,#0f172a 0%,#312e81 50%,#a21caf 100%)', motif: ['✦', '✧', '·'],
    primary: '#3730a3', accent: '#c026d3', bg: '#f6f5fd', font: 'bold', pattern: scatter(BURST, STAR, SPARKLE), tagline: 'Counting down together' },
  { key: 'christmas', label: 'Christmas', emoji: '🎄', gradient: 'linear-gradient(125deg,#14532d 0%,#15803d 45%,#b91c1c 100%)', motif: ['❄', '✦', '•'],
    primary: '#166534', accent: '#dc2626', bg: '#f6faf6', font: 'elegant', pattern: scatter(SNOW, STAR), tagline: 'Merry & bright' },
  { key: 'festival', label: 'Festival', emoji: '🪔', gradient: 'linear-gradient(125deg,#c2410c 0%,#e11d74 50%,#7c2d92 100%)', motif: ['✺', '•', '✦'],
    primary: '#c2410c', accent: '#db2777', bg: '#fff8f1', font: 'elegant', pattern: scatter(FLAME, FLOWER), tagline: 'Lights, colours, togetherness' },
  { key: 'gettogether', label: 'Get-together', emoji: '🥳', gradient: 'linear-gradient(125deg,#0e7490 0%,#2563eb 50%,#7c3aed 100%)', motif: ['•', '✦', '○'],
    primary: '#0e7490', accent: '#7c3aed', bg: '#f3fafc', font: 'playful', pattern: scatter(RING, SPARKLE), tagline: 'Good people, good times' },
  { key: 'community', label: 'Community drive', emoji: '🤝', gradient: 'linear-gradient(125deg,#065f46 0%,#0d9488 50%,#2563eb 100%)', motif: ['•', '✚', '○'],
    primary: '#047857', accent: '#2563eb', bg: '#f4faf7', font: 'bold', pattern: scatter(PLUS, HEART), tagline: 'Many hands, light work' },
  { key: 'sports', label: 'Sports day', emoji: '🏆', gradient: 'linear-gradient(125deg,#1d4ed8 0%,#0891b2 50%,#16a34a 100%)', motif: ['•', '✦', '○'],
    primary: '#1d4ed8', accent: '#16a34a', bg: '#f4f7fe', font: 'bold', pattern: scatter(STAR, CHEVRON), tagline: 'Game on!' },
];

export const themeOf = (key?: string): Theme => THEMES.find((t) => t.key === key) || THEMES[0];

/** Inline style for a themed header: gradient + a soft dot texture + a glow. */
export const themeStyle = (key?: string): React.CSSProperties => ({
  // a faint dark veil keeps white text readable on the lighter themes
  backgroundImage: `radial-gradient(circle at 14px 14px, rgba(255,255,255,.12) 1.5px, transparent 2px), linear-gradient(rgba(20,10,40,.10), rgba(20,10,40,.10)), radial-gradient(circle at 90% -10%, rgba(255,255,255,.22), transparent 45%), ${themeOf(key).gradient}`,
  backgroundSize: '28px 28px, 100% 100%, 100% 100%, 100% 100%',
});

const FONTS: Record<Theme['font'], string> = {
  bold: '"Bricolage Grotesque", "DM Sans", ui-sans-serif, system-ui, "Noto Sans Devanagari", sans-serif',
  elegant: '"Fraunces", Georgia, "Noto Sans Devanagari", serif',
  playful: '"Fredoka", "DM Sans", ui-rounded, system-ui, "Noto Sans Devanagari", sans-serif',
};
const OCC_VARS = ['--occ-primary', '--occ-accent', '--occ-bg', '--occ-font', '--occ-pattern'];

/**
 * Dress the whole page in an event's occasion while the calling screen is
 * open: brand colours (every indigo/pink class), page background, heading
 * font and a faint pattern. Pass undefined while the event is still loading
 * to keep the neutral look. Purely visual — index.css does the rest.
 */
export function useOccasion(key: string | null | undefined) {
  useLayoutEffect(() => {
    if (key == null) return;
    const th = themeOf(key);
    const root = document.documentElement;
    root.dataset.occasion = th.key;
    root.style.setProperty('--occ-primary', th.primary);
    root.style.setProperty('--occ-accent', th.accent);
    root.style.setProperty('--occ-bg', th.bg);
    root.style.setProperty('--occ-font', FONTS[th.font]);
    root.style.setProperty('--occ-pattern', th.pattern);
    const meta = document.querySelector('meta[name="theme-color"]');
    const prevMeta = meta?.getAttribute('content');
    meta?.setAttribute('content', th.primary);
    return () => {
      delete root.dataset.occasion;
      OCC_VARS.forEach((v) => root.style.removeProperty(v));
      if (meta && prevMeta) meta.setAttribute('content', prevMeta);
    };
  }, [key]);
}
