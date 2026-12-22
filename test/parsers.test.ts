import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { Encoder, Profile } from '@garmin/fitsdk';
import { TextReader, Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';
import { ImportError, parseCsv, parseFile } from '../server/parsers/index.ts';
import { sportFrom } from '../server/parsers/types.ts';
import { toActivity, toStreams } from '../server/sources/intervals.ts';
import { parseExercise } from '../server/sources/polar.ts';
import { near } from './helpers.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const START = Date.UTC(2026, 8, 6, 7, 0, 0);
const iso = (s: number) => new Date(START + s * 1000).toISOString();

const TCX = `<?xml version="1.0"?><TrainingCenterDatabase xmlns:ns3="x"><Activities><Activity Sport="Running"><Id>${iso(0)}</Id>
<Lap StartTime="${iso(0)}"><TotalTimeSeconds>120</TotalTimeSeconds><DistanceMeters>360</DistanceMeters><Calories>30</Calories><Track>
${[0, 60, 120].map((s) => `<Trackpoint><Time>${iso(s)}</Time><DistanceMeters>${s * 3}</DistanceMeters><HeartRateBpm><Value>${140 + s / 10}</Value></HeartRateBpm><Extensions><ns3:TPX><ns3:Speed>3</ns3:Speed></ns3:TPX></Extensions></Trackpoint>`).join('')}
</Track></Lap></Activity></Activities></TrainingCenterDatabase>`;
const GPX = `<gpx creator="test"><trk><name>Las</name><type>cycling</type><trkseg>${[0, 10, 20].map((s) => `<trkpt lat="${52 + s * 0.0001}" lon="21"><ele>100</ele><time>${iso(s)}</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>130</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions></trkpt>`).join('')}</trkseg></trk></gpx>`;

const TRACK = [`tp=lbs;k=0;lat=52.0;lon=21.0;alt=0.0;t=${START / 1000}`, `tp=lbs;k=1;lat=52.001;lon=21.0;alt=0.0;t=${START / 1000 + 40}`, 'tp=lbs;k=2;lat=90.0;lon=-80.0;alt=0.0;t=0', `tp=h-r;k=${START};v=141`, `tp=h-r;k=${START + 5000};v=145`, 'tp=rs;k=5;v=28'].join('\n');
const SUMMARY = { totalDistance: 111, totalCalories: 25000, avgHeartRate: 143, maxHeartRate: 150 };

async function zip(files: Record<string, string | Uint8Array>, password?: string) {
  const w = new ZipWriter(new Uint8ArrayWriter(), { password, encryptionStrength: password ? 3 : undefined });
  for (const [name, data] of Object.entries(files)) await w.add(name, typeof data === 'string' ? new TextReader(data) : new Uint8ArrayReader(data));
  return w.close();
}

test('TCX: okrążenia, tętno i prędkość z rozszerzeń', async () => {
  const [a] = (await parseFile('bieg.tcx', enc(TCX))).activities;
  assert.equal(a.sport, 'run');
  assert.equal(a.startMs, START);
  assert.equal(a.distanceM, 360);
  assert.deepEqual(a.streams!.hr, [140, 146, 152]);
  assert.deepEqual(a.streams!.speed, [3, 3, 3]);
});

test('GPX: dystans liczony z GPS, także w pliku gz', async () => {
  const [a] = (await parseFile('trasa.gpx.gz', gzipSync(enc(GPX)))).activities;
  assert.equal(a.sport, 'ride');
  assert.equal(a.name, 'Las');
  assert.ok(near(a.distanceM!, 222.4, 1));
  assert.equal(a.streams!.hr![0], 130);
});

test('FIT: plik zapisany oficjalnym SDK wraca z tymi samymi danymi', async () => {
  const e = new Encoder();
  const m = Profile.MesgNum;
  e.onMesg(m.FILE_ID, { type: 'activity', manufacturer: 'development', product: 0, timeCreated: new Date(START), serialNumber: 1 } as never);
  for (let s = 0; s <= 60; s += 10) e.onMesg(m.RECORD, { timestamp: new Date(START + s * 1000), heartRate: 150 + s / 10, distance: s * 3, enhancedSpeed: 3 } as never);
  e.onMesg(m.SESSION, { timestamp: new Date(START + 60_000), startTime: new Date(START), sport: 'running', totalElapsedTime: 60, totalTimerTime: 60, totalDistance: 180, avgHeartRate: 153, maxHeartRate: 156 } as never);
  const [a] = (await parseFile('a.fit', e.close())).activities;
  assert.equal(a.sport, 'run');
  assert.equal(a.startMs, START);
  assert.equal(a.durationS, 60);
  assert.ok(near(a.distanceM!, 180, 0.1));
  assert.deepEqual(a.streams!.hr, [150, 151, 152, 153, 154, 155, 156]);
});

test('Huawei: starszy układ w zaszyfrowanym ZIP-ie, z błędnym partTimeMap', async () => {
  const attribute = `HW_EXT_TRACK_DETAIL@is${TRACK}&&HW_EXT_TRACK_SIMPLIFY@is${JSON.stringify(SUMMARY)}`;
  const json = `[{"sportType":4,"startTime":${START},"totalTime":60000,"totalDistance":111,"timeZone":"+0200","partTimeMap":{1.0:300.0,2.0:290.0},"attribute":${JSON.stringify(attribute)}}]`;
  const file = await zip({ 'Motion path detail data & description/motion path detail data.json': json }, 'Haslo123');
  const [a] = (await parseFile('HUAWEI_HEALTH.zip', file, 'Haslo123')).activities;
  assert.equal(a.source, 'huawei');
  assert.equal(a.sport, 'run');
  assert.equal(a.startMs, START);
  assert.equal(a.tzOffsetMin, 120);
  assert.equal(a.calories, 25);
  const s = a.streams!;
  assert.deepEqual(s.t, [0, 5, 40]);
  assert.deepEqual(s.hr, [141, 145, null]);
  assert.equal(s.speed![1], 2.8);
  assert.ok(near(s.dist!.at(-1)!, 111.2, 1), 'znacznik pauzy 90/-80 nie może wejść do dystansu');
  await assert.rejects(parseFile('h.zip', file), ImportError);
  await assert.rejects(parseFile('h.zip', file, 'zle'), ImportError);
});

test('Huawei: układ od listopada 2026 z detailData i summaryData', async () => {
  const json = JSON.stringify([{ startTime: START, timeZone: '+0100', detailData: TRACK, summaryData: JSON.stringify({ ...SUMMARY, sportType: 3, totalTime: 60000 }) }]);
  const [a] = (await parseFile('motion path detail data.json', enc(json))).activities;
  assert.equal(a.sport, 'ride');
  assert.equal(a.durationS, 60);
  assert.equal(a.avgHr, 143);
});

test('archiwum Stravy: nazwa i sport z CSV niezależnie od języka nagłówków', async () => {
  const csv = 'Identyfikator aktywności,Data,Nazwa aktywności,Rodzaj aktywności,Plik\n991,"6 wrz 2026, 07:00:00","Bieg, ""szybki""",Run,activities/991.gpx.gz\n';
  const { activities } = await parseFile('export.zip', await zip({ 'activities.csv': csv, 'activities/991.gpx.gz': gzipSync(enc(GPX)), 'media/a.jpg': 'x' }));
  assert.equal(activities.length, 1);
  assert.deepEqual([activities[0].source, activities[0].sourceId, activities[0].name, activities[0].sport], ['strava', '991', 'Bieg, "szybki"', 'run']);
});

test('uszkodzony plik w archiwum nie przerywa importu', async () => {
  const r = await parseFile('x.zip', await zip({ 'a.fit': 'to nie fit', 'b.gpx': GPX }));
  assert.equal(r.activities.length, 1);
  assert.equal(r.failed[0].file, 'a.fit');
});

test('eksport Polar Flow: czas lokalny i prędkość w km/h', async () => {
  const at = (s: number) => new Date(Date.UTC(2026, 8, 6, 9, 0, s)).toISOString().slice(0, 23);
  const json = JSON.stringify({ exportVersion: '1.6', exercises: [{ startTime: at(0), timezoneOffset: 120, duration: 'PT1M', sport: 'RUNNING', heartRate: { avg: 150, max: 160 }, samples: { heartRate: [{ dateTime: at(0), value: 148 }, { dateTime: at(1), value: 149 }], speed: [{ dateTime: at(0), value: 10.8 }] } }] });
  const [a] = (await parseFile('training-session-2026.json', enc(json))).activities;
  assert.equal(a.startMs, START);
  assert.deepEqual(a.streams!.hr, [148, 149]);
  assert.ok(near(a.streams!.speed![0]!, 3, 1e-9));
});

test('AccessLink: próbki, luki null, RR i czas lokalny z przesunięciem', () => {
  const a = parseExercise({ id: '2AC', start_time: '2026-09-06T09:00:00', start_time_utc_offset: 120, duration: 'PT0M10S', distance: 30, heart_rate: { average: 150, maximum: 155 }, sport: 'OTHER', detailed_sport_info: 'RUNNING', device: 'Polar H10', samples: [{ 'recording-rate': 5, 'sample-type': '0', data: '0,150,null' }, { 'recording-rate': 5, 'sample-type': '1', data: '10.8,10.8,10.8' }, { 'recording-rate': null, 'sample-type': '11', data: '400,null,405' }] })!;
  assert.equal(a.startMs, START);
  assert.equal(a.sport, 'run');
  assert.equal(a.durationS, 10);
  assert.deepEqual(a.streams!.t, [0, 5, 10]);
  assert.deepEqual(a.streams!.hr, [null, 150, null]);
  assert.deepEqual(a.streams!.rr, [400, 405]);
  assert.ok(near(a.streams!.speed![0]!, 3, 1e-9));
});

test('intervals.icu: strumienie z latlng rozdzielonym na data i data2', () => {
  const s = toStreams([{ type: 'time', data: [0, 1] }, { type: 'heartrate', data: [120, 121] }, { type: 'latlng', data: [52, 52.1], data2: [21, 21.1] }, { type: 'watts', data: [] }])!;
  assert.deepEqual([s.hr, s.lat, s.lng, s.watts], [[120, 121], [52, 52.1], [21, 21.1], undefined]);
  const a = toActivity({ id: 'i1', source: 'HUAWEI', type: 'Run', start_date: '2026-09-06T07:00:00Z', start_date_local: '2026-09-06T09:00:00', elapsed_time: 60 }, s);
  assert.deepEqual([a.startMs, a.tzOffsetMin, a.sport, a.origin], [START, 120, 'run', 'HUAWEI']);
});

test('dyscypliny z różnych serwisów', () => {
  const cases = { WeightTraining: 'strength', strength_training: 'strength', TREADMILL_RUNNING: 'run', INDOOR_CYCLING: 'ride', VirtualRide: 'ride', LapSwimming: 'swim', HIKING: 'walk', YOGA: 'mobility', TrailRun: 'run', OTHER: 'other' };
  for (const [raw, sport] of Object.entries(cases)) assert.equal(sportFrom(raw), sport, raw);
});

test('CSV z cudzysłowami i nową linią w polu', () => assert.deepEqual(parseCsv('a,"b\n""c""",d\r\n1,2,3'), [['a', 'b\n"c"', 'd'], ['1', '2', '3']]));
