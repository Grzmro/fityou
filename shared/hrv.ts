/** Norma HRV: średnia z poprzednich 28 dni ± pół odchylenia standardowego, liczona na logarytmach. */
export function hrvBand(base: number[]): { mean: number; sd: number; lo: number; hi: number } | null {
  if (base.length < 10) return null;
  const v = base.map(Math.log);
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  const sd = Math.max(0.05, Math.sqrt(v.reduce((a, x) => a + (x - mean) ** 2, 0) / (v.length - 1)));
  return { mean, sd, lo: Math.exp(mean - sd / 2), hi: Math.exp(mean + sd / 2) };
}
