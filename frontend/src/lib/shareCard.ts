// Renders a thank-you note as a 1080×1350 PNG (Instagram / WhatsApp-status
// friendly) entirely in the browser — no server, no upload.

interface CardInput {
  eventName: string;
  personName: string;
  note: string;
  stats: Array<{ label: string; value: string | number }>;
  gradient?: [string, string, string];
}

const W = 1080;
const H = 1350;

const wrap = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number) => {
  const lines: string[] = [];
  for (const para of text.split(/\n+/)) {
    // split on spaces; for scripts without spaces fall back to characters
    const tokens = para.includes(' ') ? para.split(' ') : Array.from(para);
    const joiner = para.includes(' ') ? ' ' : '';
    let line = '';
    for (const t of tokens) {
      const test = line ? line + joiner + t : t;
      if (ctx.measureText(test).width > maxWidth && line) { lines.push(line); line = t; }
      else line = test;
    }
    if (line) lines.push(line);
  }
  return lines;
};

const loadImage = (src: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = reject;
  img.src = src;
});

export async function renderThankYouCard(input: CardInput): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const [a, b, c] = input.gradient || ['#6d28d9', '#c026d3', '#f97316'];
  const font = (w: number, px: number) => `${w} ${px}px "Plus Jakarta Sans", "Noto Sans Devanagari", system-ui, sans-serif`;
  // Wait briefly for web fonts; never hang on it
  try { await Promise.race([document.fonts?.ready, new Promise((r) => setTimeout(r, 1200))]); } catch { /* ignore */ }

  // Background
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, a); g.addColorStop(0.6, b); g.addColorStop(1, c);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(255,255,255,.08)';
  ctx.beginPath(); ctx.arc(W - 80, 120, 260, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(60, H - 80, 220, 0, Math.PI * 2); ctx.fill();

  // Brand
  try {
    const logo = await Promise.race([loadImage('/favicon.svg'), new Promise<never>((_, rej) => setTimeout(() => rej(new Error('slow')), 1500))]);
    ctx.drawImage(logo, 80, 80, 84, 84);
  } catch { /* no logo */ }
  ctx.fillStyle = '#fff';
  ctx.font = font(800, 44); ctx.fillText('milkar', 184, 128);
  ctx.font = font(500, 24); ctx.fillStyle = 'rgba(255,255,255,.75)'; ctx.fillText('plan it together', 186, 160);

  // Heading
  ctx.fillStyle = 'rgba(255,255,255,.8)'; ctx.font = font(600, 30);
  ctx.fillText(input.eventName.toUpperCase().slice(0, 40), 80, 270);
  ctx.fillStyle = '#fff'; ctx.font = font(800, 68);
  ctx.fillText(`Thank you, ${input.personName}!`.slice(0, 30), 80, 350);

  // Note card
  const cardY = 400; const cardH = 640;
  ctx.fillStyle = 'rgba(255,255,255,.95)';
  ctx.beginPath(); ctx.roundRect(60, cardY, W - 120, cardH, 40); ctx.fill();
  ctx.fillStyle = '#d97706'; ctx.font = font(800, 120); ctx.fillText('“', 100, cardY + 130);
  ctx.fillStyle = '#1f2937';
  let size = 52;
  let lines: string[] = [];
  for (; size >= 26; size -= 2) {
    ctx.font = font(500, size);
    lines = wrap(ctx, input.note, W - 260);
    if (lines.length * size * 1.45 <= cardH - 170) break;
  }
  lines.forEach((l, i) => ctx.fillText(l, 130, cardY + 150 + i * size * 1.45));

  // Stats
  const sy = cardY + cardH + 50;
  const colW = (W - 160) / input.stats.length;
  input.stats.forEach((s, i) => {
    const x = 80 + i * colW;
    ctx.fillStyle = 'rgba(255,255,255,.16)';
    ctx.beginPath(); ctx.roundRect(x, sy, colW - 20, 150, 28); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = font(800, 60); ctx.fillText(String(s.value), x + 30, sy + 80);
    ctx.font = font(500, 26); ctx.fillStyle = 'rgba(255,255,255,.8)'; ctx.fillText(s.label, x + 30, sy + 122);
  });

  ctx.font = font(500, 24); ctx.fillStyle = 'rgba(255,255,255,.7)';
  ctx.fillText(`Organised together on Milkar · ${window.location.host}`, 80, H - 50);

  return new Promise((resolve, reject) => canvas.toBlob((bl) => (bl ? resolve(bl) : reject(new Error('Could not draw the card'))), 'image/png'));
}
