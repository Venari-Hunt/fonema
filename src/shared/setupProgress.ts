export type PartState = { part: string; state: 'working' | 'done' | 'failed' | 'skipped'; note: string };

/** Rough download sizes in GB, for one bar over all parts (docs/setup.md). */
const GB: Record<string, number> = { ytdlp: 0.062, ffmpeg: 0.1, engine: 2.1, models: 4.8 };

/** How much of the whole download is here, 0-100. A working part's note is Rust's "2.3 of about 4.8 GB". */
export function setupPercent(parts: PartState[]): number {
  let have = 0, all = 0;
  for (const p of parts) {
    if (p.state === 'skipped') continue;
    const gb = GB[p.part] ?? 0;
    all += gb;
    const got = p.state === 'working' ? parseFloat(p.note) : NaN;
    have += p.state === 'done' ? gb : Number.isFinite(got) ? Math.min(got, gb) : 0;
  }
  return all ? Math.round((have / all) * 100) : 100;
}
