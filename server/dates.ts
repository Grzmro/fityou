const pad = (n: number) => String(n).padStart(2, '0');

/** Czas lokalny jako 'YYYY-MM-DDTHH:MM:SS'. Bez podanego przesunięcia używa strefy komputera. */
export function toLocalIso(ms: number, tzOffsetMin?: number | null): string {
  if (tzOffsetMin != null) return new Date(ms + tzOffsetMin * 60_000).toISOString().slice(0, 19);
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export const today = () => toLocalIso(Date.now()).slice(0, 10);

/** Arytmetyka na dniach liczona w UTC, żeby zmiana czasu nie gubiła doby. */
export function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** 0 = poniedziałek … 6 = niedziela */
export function weekday(date: string): number {
  return (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
}

export const mondayOf = (date: string) => addDays(date, -weekday(date));

/** Kolejny numer tygodnia, stały niezależnie od roku. */
export const weekIndex = (date: string) => Math.floor(daysBetween('2024-01-01', mondayOf(date)) / 7);

export function isDate(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
}

/** 'PT1H2M3.5S' → sekundy */
export function isoDuration(s: unknown): number {
  const m = /^P(?:(\d+)D)?T?(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(String(s ?? ''));
  if (!m) return 0;
  return Number(m[1] ?? 0) * 86_400 + Number(m[2] ?? 0) * 3600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0);
}
