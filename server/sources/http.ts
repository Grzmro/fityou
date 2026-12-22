export class SourceError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** GET/POST z limitem czasu i jednym ponowieniem po 429. 204 i 404 zwraca jako null. */
export async function request(url: string, init: RequestInit, label: string): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
    } catch (err) {
      throw new SourceError(`${label}: brak połączenia (${(err as Error).message})`);
    }
    if (res.status === 429 && attempt === 0) {
      const wait = Number(res.headers.get('retry-after') ?? 5);
      if (wait <= 30) {
        await sleep(wait * 1000);
        continue;
      }
    }
    if (res.status === 204 || res.status === 404) return null;
    if (!res.ok) throw new SourceError(`${label}: serwer odpowiedział ${res.status}`, res.status);
    const body = await res.text();
    return body ? JSON.parse(body) : null;
  }
}

export const pause = sleep;
