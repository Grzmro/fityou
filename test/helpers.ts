import type { Num, Streams } from '../shared/types.ts';

/** Równy wysiłek: [minuty, tętno, m/s] */
export function effort(blocks: [number, number, number][], step = 1): Streams {
  const s = { t: [] as number[], hr: [] as Num[], speed: [] as Num[], dist: [] as Num[] };
  let t = 0;
  let d = 0;
  for (const [min, hr, v] of blocks) {
    for (let i = 0; i < min * 60; i += step) {
      s.t.push(t);
      s.hr.push(hr + Math.sin(t / 7));
      s.speed.push(v);
      s.dist.push(d);
      t += step;
      d += v * step;
    }
  }
  return s;
}
export const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
