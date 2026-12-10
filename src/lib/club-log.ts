import { z } from 'zod';
import { ImportedClubRound, ImportedClubShot, type Bag, type Round } from '@/schemas/round';
import { courseEntries, getCourse } from './courses';
import { bearing, distYd, type LngLat } from './geo';
import type { RoundSummary } from './stats';

export type ClubLogShot = {
  id: string;
  club: string;
  course: string;
  hole: number;
  time: number;
  start: LngLat | null;
  end: LngLat | null;
  yards: number | null;
  source: 'maybe.golf' | '18Birdies';
  reference?: LngLat;
};

const normalizeClubLogCourse = (name: string) => name.trim().toLowerCase().replace(/ golf course$/, '');

export function scoringHistory(summaries: RoundSummary[], rounds: Record<string, Round>, imported: Bag['importedRounds']) {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });
  const key = (course: string, t: number, holes: number, score: number) =>
    `${day.format(t)}|${normalizeClubLogCourse(course)}|${holes}|${score}`;
  const native = summaries.map(s => ({ ...s, course: rounds[s.id].courseName, imported: false as const }));
  const seen = new Set(native.map(s => key(s.course, s.t * 1000, s.holes, s.score)));
  const extra = (imported ?? []).filter(r => !seen.has(key(r.course, r.time, r.holes, r.score)))
    .map(r => ({ ...r, t: r.time / 1000, differential: null, imported: true as const }));
  return [...native, ...extra].sort((a, b) => a.t - b.t);
}

export function clubLog(rounds: Round[], imported: ImportedClubShot[]): ClubLogShot[] {
  const native: ClubLogShot[] = rounds.flatMap(r => Object.entries(r.holes).flatMap(([hole, h]) => {
    const reference = getCourse(r.courseId)?.holes.find(item => item.number === Number(hole))?.green.center;
    return h.shots.map((s, i) => ({
      id: `${r.id}:${hole}:${s.id ?? i}`, club: s.club, course: r.courseName,
      hole: Number(hole), time: s.t, start: s.pos, end: s.end,
      yards: s.pos && s.end ? distYd(s.pos, s.end) : null,
      source: 'maybe.golf' as const, reference: reference ?? h.pin ?? undefined,
    }));
  }));
  const extra: ClubLogShot[] = imported.map(s => ({
    ...s, source: '18Birdies',
    reference: courseEntries.find(({ course }) => course && normalizeClubLogCourse(course.name) === normalizeClubLogCourse(s.course))
      ?.course?.holes.find(h => h.number === s.hole)?.green.center,
  }));
  return [...native, ...extra].sort((a, b) => b.time - a.time);
}

export function dispersionPoint(shot: ClubLogShot): [number, number] | null {
  const { start, end, reference } = shot;
  if (!start || !end || !reference || distYd(start, reference) < 1) return null;
  const angle = (bearing(start, end) - bearing(start, reference)) * Math.PI / 180;
  const yards = distYd(start, end);
  return [yards * Math.sin(angle), yards * Math.cos(angle)];
}

const point = z.object({ longitude: z.number(), latitude: z.number() });
const birdiesShot = z.object({
  timestamp: z.number(), holeNumber: z.number(), startPoint: point, endPoint: point,
  distanceInYards: z.number().nonnegative(),
  stickTypeAndNumber: z.object({ type: z.string(), number: z.union([z.string(), z.number()]) }),
});
const birdiesGolf = z.object({
  activityData: z.object({ rounds: z.array(z.object({
    id: z.string(), clubId: z.object({ id: z.string() }),
    timestamp: z.number().optional(), strokes: z.number().optional(), score: z.number().optional(),
    holeStrokes: z.array(z.number().int().nonnegative().nullable()).optional(), shotEntries: z.array(z.unknown()).nullish(),
  })) }),
  playedClubs: z.array(z.object({ clubId: z.string(), name: z.string() })),
});

function clubId(type: string, number: string) {
  if (type === 'WOOD' && number === '1') return 'dr';
  if (type === 'WOOD') return `${number}w`;
  if (type === 'IRON') return `${number}i`;
  if (type === 'HYBRID') return `${number}h`;
  if (type === 'WEDGE') return `${number.toLowerCase()}w`;
  if (type === 'PUTTER') return 'pt';
  return `${type} ${number}`;
}

export function readBirdiesShots(input: unknown) {
  if (!input || typeof input !== 'object') throw new Error('Choose an 18Birdies JSON export.');
  const file = input as { myData?: { activityData?: unknown; clubData?: { playedClubs?: unknown } }; golf?: unknown };
  const parsed = birdiesGolf.safeParse(file.golf ?? {
    activityData: file.myData?.activityData, playedClubs: file.myData?.clubData?.playedClubs,
  });
  if (!parsed.success) throw new Error('Choose an 18Birdies account archive or golf-only export.');
  const names = new Map(parsed.data.playedClubs.map(c => [c.clubId, c.name]));
  const shots = new Map<string, ImportedClubShot>();
  const rounds: z.infer<typeof ImportedClubRound>[] = [];
  for (const round of parsed.data.activityData.rounds) {
    const course = names.get(round.clubId.id) ?? 'Unknown course';
    const holeScores = Object.fromEntries((round.holeStrokes ?? []).flatMap((s, i) => s ? [[i + 1, s]] : []));
    const card = ImportedClubRound.safeParse({
      id: round.id, course, time: round.timestamp, score: round.strokes, toPar: round.score,
      holes: Object.keys(holeScores).length, holeScores,
    });
    if (card.success) rounds.push(card.data);
    for (const entry of round.shotEntries ?? []) {
      const s = birdiesShot.safeParse(entry);
      if (!s.success) continue;
      const { timestamp, holeNumber, stickTypeAndNumber, startPoint, endPoint, distanceInYards } = s.data;
      const club = clubId(stickTypeAndNumber.type, String(stickTypeAndNumber.number));
      const id = `18birdies:${round.id}:${holeNumber}:${timestamp}:${club}`;
      const shot = ImportedClubShot.safeParse({
        id, club, course, hole: holeNumber, time: timestamp,
        start: [startPoint.longitude, startPoint.latitude], end: [endPoint.longitude, endPoint.latitude], yards: distanceInYards,
      });
      if (shot.success) shots.set(id, shot.data);
    }
  }
  return { shots: [...shots.values()], rounds };
}
