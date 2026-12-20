// Occasion themes. Milkar is for any get-together — birthdays, weddings, New
// Year, Christmas, festivals, community drives — so the look follows the event
// instead of one festival. The app chrome itself stays neutral (violet/coral).

export interface Theme {
  key: string;
  label: string;
  emoji: string;
  /** Header / cover gradient (CSS) */
  gradient: string;
  /** Small decorative glyphs scattered on covers */
  motif: string[];
}

export const THEMES: Theme[] = [
  { key: 'celebration', label: 'Celebration', emoji: '🎉', gradient: 'linear-gradient(125deg,#6d28d9 0%,#db2777 55%,#f97316 100%)', motif: ['✦', '•', '✧'] },
  { key: 'birthday', label: 'Birthday', emoji: '🎂', gradient: 'linear-gradient(125deg,#be185d 0%,#ec4899 50%,#ea580c 100%)', motif: ['🎈', '✦', '•'] },
  { key: 'wedding', label: 'Wedding', emoji: '💍', gradient: 'linear-gradient(125deg,#9f1239 0%,#be185d 45%,#d97706 100%)', motif: ['❀', '✦', '•'] },
  { key: 'newyear', label: 'New Year', emoji: '🎆', gradient: 'linear-gradient(125deg,#0f172a 0%,#312e81 50%,#a21caf 100%)', motif: ['✦', '✧', '·'] },
  { key: 'christmas', label: 'Christmas', emoji: '🎄', gradient: 'linear-gradient(125deg,#14532d 0%,#15803d 45%,#b91c1c 100%)', motif: ['❄', '✦', '•'] },
  { key: 'festival', label: 'Festival', emoji: '🪔', gradient: 'linear-gradient(125deg,#c2410c 0%,#e11d74 50%,#7c2d92 100%)', motif: ['✺', '•', '✦'] },
  { key: 'gettogether', label: 'Get-together', emoji: '🥳', gradient: 'linear-gradient(125deg,#0e7490 0%,#2563eb 50%,#7c3aed 100%)', motif: ['•', '✦', '○'] },
  { key: 'community', label: 'Community drive', emoji: '🤝', gradient: 'linear-gradient(125deg,#065f46 0%,#0d9488 50%,#2563eb 100%)', motif: ['•', '✚', '○'] },
  { key: 'sports', label: 'Sports day', emoji: '🏆', gradient: 'linear-gradient(125deg,#1d4ed8 0%,#0891b2 50%,#16a34a 100%)', motif: ['•', '✦', '○'] },
];

export const themeOf = (key?: string): Theme => THEMES.find((t) => t.key === key) || THEMES[0];

/** Inline style for a themed header: gradient + a soft dot texture + a glow. */
export const themeStyle = (key?: string): React.CSSProperties => ({
  // a faint dark veil keeps white text readable on the lighter themes
  backgroundImage: `radial-gradient(circle at 14px 14px, rgba(255,255,255,.12) 1.5px, transparent 2px), linear-gradient(rgba(20,10,40,.10), rgba(20,10,40,.10)), radial-gradient(circle at 90% -10%, rgba(255,255,255,.22), transparent 45%), ${themeOf(key).gradient}`,
  backgroundSize: '28px 28px, 100% 100%, 100% 100%, 100% 100%',
});
