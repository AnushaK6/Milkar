// Estimates whether a recorded voice sounds lower (typically male) or higher
// (typically female) from its median pitch, so read-aloud of translated voice
// notes can use a Polly voice similar to the original speaker. Runs entirely in
// the browser; only the resulting label is sent to the server.

export type VoiceGender = 'male' | 'female';

/** Median fundamental frequency (Hz) of the voiced parts of a recording. */
async function medianPitch(blob: Blob): Promise<number | null> {
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  const ctx = new Ctx();
  try {
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    const data = buf.getChannelData(0);
    const sr = buf.sampleRate;
    const frame = 2048, hop = 1024;
    const minLag = Math.floor(sr / 350), maxLag = Math.floor(sr / 70); // 70–350 Hz speech range
    const pitches: number[] = [];
    // Cap analysis at ~20 s so long notes stay quick
    const end = Math.min(data.length - frame, sr * 20);
    for (let start = 0; start < end; start += hop) {
      let energy = 0;
      for (let i = 0; i < frame; i++) energy += data[start + i] ** 2;
      if (Math.sqrt(energy / frame) < 0.02) continue; // silence
      let best = 0, bestLag = 0;
      for (let lag = minLag; lag <= maxLag; lag++) {
        let sum = 0;
        for (let i = 0; i < frame - lag; i++) sum += data[start + i] * data[start + i + lag];
        if (sum > best) { best = sum; bestLag = lag; }
      }
      if (bestLag && best / energy > 0.3) pitches.push(sr / bestLag); // clearly periodic = voiced
    }
    if (pitches.length < 5) return null;
    pitches.sort((a, b) => a - b);
    return pitches[Math.floor(pitches.length / 2)];
  } catch {
    return null;
  } finally {
    ctx.close().catch(() => {});
  }
}

/** 'male' below ~165 Hz, 'female' above; undefined if the note is too short/noisy to tell. */
export async function detectVoiceGender(blob: Blob): Promise<VoiceGender | undefined> {
  const f0 = await medianPitch(blob);
  if (!f0) return undefined;
  return f0 < 165 ? 'male' : 'female';
}
