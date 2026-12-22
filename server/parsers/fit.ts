import { Decoder, Stream } from '@garmin/fitsdk';
import { sportFrom, type ParsedActivity } from './types.ts';
import { lastValue, toStreams } from './xml.ts';

const SEMICIRCLE = 180 / 2 ** 31;

interface Mesg {
  [key: string]: unknown;
}
const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const ms = (x: unknown) => (x instanceof Date ? x.getTime() : null);

export function parseFit(bytes: Uint8Array): ParsedActivity[] {
  const decoder = new Decoder(Stream.fromByteArray([...bytes]));
  if (!decoder.isFIT()) throw new Error('To nie jest plik FIT');
  const messages = decoder.read().messages as Record<string, Mesg[] | undefined>;
  const records = (messages.recordMesgs ?? []).filter((r) => ms(r.timestamp) != null);
  const sessions = messages.sessionMesgs ?? [];
  const first = sessions[0];
  const startMs = ms(first?.startTime) ?? ms(records[0]?.timestamp);
  if (startMs == null) return [];

  const streams = records.length
    ? toStreams(records.map((r) => ({
        ms: ms(r.timestamp)!,
        hr: n(r.heartRate),
        dist: n(r.distance),
        alt: n(r.enhancedAltitude) ?? n(r.altitude),
        cad: n(r.cadence),
        speed: n(r.enhancedSpeed) ?? n(r.speed),
        watts: n(r.power),
        lat: n(r.positionLat) == null ? null : n(r.positionLat)! * SEMICIRCLE,
        lng: n(r.positionLong) == null ? null : n(r.positionLong)! * SEMICIRCLE,
      })), startMs)
    : null;
  const rr = (messages.hrvMesgs ?? [])
    .flatMap((m) => (Array.isArray(m.time) ? m.time : [m.time]))
    .filter((x): x is number => typeof x === 'number' && x > 0.2 && x < 3)
    .map((x) => x * 1000);
  if (streams && rr.length) streams.rr = rr;

  const elapsed = records.length ? (ms(records[records.length - 1].timestamp)! - startMs) / 1000 : 0;
  const file = messages.fileIdMesgs?.[0];
  return [{
    source: 'file',
    sourceId: String(Math.round(startMs / 1000)),
    sport: sportFrom(sessions.length > 1 ? 'multisport' : `${first?.sport ?? ''} ${first?.subSport ?? ''}`),
    startMs,
    durationS: n(first?.totalElapsedTime) ?? elapsed,
    movingS: n(first?.totalTimerTime),
    distanceM: n(first?.totalDistance) ?? lastValue(streams?.dist),
    elevGainM: n(first?.totalAscent),
    avgHr: n(first?.avgHeartRate),
    maxHr: n(first?.maxHeartRate),
    calories: n(first?.totalCalories),
    avgPower: n(first?.avgPower),
    device: [file?.manufacturer, file?.productName ?? file?.garminProduct].filter((x) => typeof x === 'string').join(' ') || null,
    streams,
  }];
}
