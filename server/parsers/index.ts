import { gunzipSync } from 'node:zlib';
import { configure, Uint8ArrayReader, Uint8ArrayWriter, ZipReader, type FileEntry } from '@zip.js/zip.js';
import { parseFit } from './fit.ts';
import { parseHuawei } from './huawei.ts';
import { parsePolarFlow } from './polarFlow.ts';
import { sportFrom, type ParsedActivity } from './types.ts';
import { parseGpx, parseTcx } from './xml.ts';

configure({ useWebWorkers: false });

export class ImportError extends Error {}

export interface ParseResult {
  activities: ParsedActivity[];
  failed: { file: string; error: string }[];
}

const MAX_ENTRY_BYTES = 400 * 1024 * 1024;
const text = (bytes: Uint8Array) => new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '').trimStart();
const base = (path: string) => path.split(/[\\/]/).pop() ?? path;

export async function parseFile(name: string, bytes: Uint8Array, password?: string): Promise<ParseResult> {
  if (/\.zip$/i.test(name) || (bytes[0] === 0x50 && bytes[1] === 0x4b)) return parseZip(bytes, password);
  return { activities: parseSingle(name, bytes), failed: [] };
}

function parseSingle(name: string, bytes: Uint8Array): ParsedActivity[] {
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) return parseSingle(name.replace(/\.gz$/i, ''), gunzipSync(bytes, { maxOutputLength: MAX_ENTRY_BYTES }));
  if (/\.fit$/i.test(name)) return parseFit(bytes);
  if (/\.tcx$/i.test(name)) return parseTcx(text(bytes));
  if (/\.gpx$/i.test(name)) return parseGpx(text(bytes));
  if (/\.json$/i.test(name)) {
    const body = text(bytes);
    return body.startsWith('[') ? parseHuawei(body) : parsePolarFlow(body);
  }
  throw new ImportError('Nieobsługiwany format. Wgraj FIT, TCX, GPX, JSON albo ZIP z eksportem.');
}

const WANTED = /(\.(fit|tcx|gpx)(\.gz)?|motion path detail data.*\.json|training-session[^/]*\.json)$/i;

async function parseZip(bytes: Uint8Array, password?: string): Promise<ParseResult> {
  const reader = new ZipReader(new Uint8ArrayReader(bytes), { password: password || undefined });
  const result: ParseResult = { activities: [], failed: [] };
  try {
    const entries = (await reader.getEntries()).filter((e): e is FileEntry => !e.directory);
    if (entries.some((e) => e.encrypted) && !password) throw new ImportError('Archiwum jest zaszyfrowane. Podaj hasło ustawione przy eksporcie.');
    const read = async (e: FileEntry) => {
      if (e.uncompressedSize > MAX_ENTRY_BYTES) throw new ImportError(`Plik ${base(e.filename)} jest za duży`);
      try {
        return await e.getData(new Uint8ArrayWriter());
      } catch (err) {
        if (/password/i.test(String((err as Error)?.message))) throw new ImportError('Nieprawidłowe hasło do archiwum.');
        throw err;
      }
    };
    const csv = entries.find((e) => /(^|\/)activities\.csv$/i.test(e.filename));
    const strava = csv ? stravaIndex(text(await read(csv))) : null;
    const wanted = entries.filter((e) => WANTED.test(e.filename));
    if (!wanted.length) throw new ImportError('W archiwum nie ma treningów (FIT, TCX, GPX ani JSON z Huawei lub Polar).');
    for (const e of wanted) {
      try {
        const parsed = parseSingle(base(e.filename), await read(e));
        const meta = strava?.get(base(e.filename).toLowerCase());
        if (strava) {
          for (const a of parsed) {
            a.source = 'strava';
            if (meta?.id) a.sourceId = meta.id;
            if (meta?.name) a.name = meta.name;
            const sport = sportFrom(meta?.type);
            if (sport !== 'other') a.sport = sport;
          }
        }
        result.activities.push(...parsed);
      } catch (err) {
        if (err instanceof ImportError) throw err;
        result.failed.push({ file: base(e.filename), error: (err as Error).message });
      }
    }
    return result;
  } catch (err) {
    if (err instanceof ImportError) throw err;
    throw new ImportError(`Nie udało się odczytać archiwum: ${(err as Error).message}`);
  } finally {
    await reader.close();
  }
}

/** Nagłówki activities.csv są w języku konta, więc kolumna z plikiem jest wykrywana po zawartości. */
export function stravaIndex(csv: string): Map<string, { id: string; name: string; type: string }> {
  const rows = parseCsv(csv).slice(1);
  const out = new Map<string, { id: string; name: string; type: string }>();
  for (const r of rows) {
    const file = r.find((c) => /^activities\/.+\.\w+/.test(c));
    if (file) out.set(base(file).toLowerCase(), { id: r[0], name: r[2] ?? '', type: r[3] ?? '' });
  }
  return out;
}

export function parseCsv(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c === '"' && input[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && input[i + 1] === '\n') i++;
      row.push(cell);
      if (row.length > 1 || row[0]) rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}
