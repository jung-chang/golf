// Every round you've played, tracked here or imported from 18Birdies, in one shape for lists and trends.
import type { Bag, ImportedClubRound, Round } from '@/schemas/round';
import { normalizeClubLogCourse } from './club-log';
import { courseEntries } from './courses';
import { finished, holeScore } from './round';
import { summarize } from './stats';

export type HoleResult = { hole: number; par: number | null; score: number };

export type PlayedRound = {
  id: string;
  source: 'tracked' | '18Birdies';
  t: number; // epoch ms
  course: string;
  tees?: string;
  holes: number;
  score: number;
  toPar: number;
  putts: number | null; // null when putts weren't logged
  gir: number | null; // greens hit, of `puttHoles`
  puttHoles: number;
  differential: number | null;
  gameId?: string;
  done: boolean;
  results: HoleResult[]; // played holes only, in order
};

const installedPars = (course: string) => {
  const c = courseEntries.find((e) => e.course && normalizeClubLogCourse(e.course.name) === normalizeClubLogCourse(course))?.course;
  return c ? new Map(c.holes.map((h) => [h.number, h.par])) : null;
};

export function fromTracked(r: Round): PlayedRound {
  const s = summarize(r);
  return {
    id: r.id, source: 'tracked', t: Date.parse(r.date), course: r.courseName, tees: r.teeName,
    holes: s.holes, score: s.score, toPar: s.toPar,
    putts: s.girHoles ? s.putts : null, gir: s.girHoles ? s.gir : null, puttHoles: s.girHoles,
    differential: s.differential, gameId: r.gameId, done: r.done,
    results: Object.keys(r.pars).map(Number).sort((a, b) => a - b)
      .filter((n) => finished(r.holes[n])).map((n) => ({ hole: n, par: r.pars[n] ?? null, score: holeScore(r.holes[n]) })),
  };
}

export function fromImported(r: ImportedClubRound): PlayedRound {
  const pars = installedPars(r.course);
  return {
    id: r.id, source: '18Birdies', t: r.time, course: r.course, holes: r.holes, score: r.score, toPar: r.toPar,
    putts: null, gir: null, puttHoles: 0, differential: null, done: true,
    results: Object.entries(r.holeScores ?? {}).map(([n, score]) => ({ hole: Number(n), par: pars?.get(Number(n)) ?? null, score })),
  };
}

/** Newest first. An imported round that matches a tracked one (same day, course, holes and score) is dropped. */
export function playedRounds(rounds: Record<string, Round>, imported: Bag['importedRounds']): PlayedRound[] {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });
  const key = (r: PlayedRound) => `${day.format(r.t)}|${normalizeClubLogCourse(r.course)}|${r.holes}|${r.score}`;
  const tracked = Object.values(rounds).filter((r) => !r.done || Object.values(r.holes).some((h) => holeScore(h) > 0)).map(fromTracked);
  const seen = new Set(tracked.map(key));
  const extra = (imported ?? []).map(fromImported).filter((r) => !seen.has(key(r)));
  return [...tracked, ...extra].sort((a, b) => b.t - a.t);
}

/** How each hole went against par: birdie-or-better, par, bogey, double-or-worse, and average score by par. */
export function scoreMix(rounds: PlayedRound[]) {
  const mix = { birdie: 0, par: 0, bogey: 0, double: 0 };
  const byPar: Record<3 | 4 | 5, number[]> = { 3: [], 4: [], 5: [] };
  for (const r of rounds) for (const h of r.results) {
    if (h.par == null) continue;
    const d = h.score - h.par;
    mix[d < 0 ? 'birdie' : d === 0 ? 'par' : d === 1 ? 'bogey' : 'double']++;
    if (h.par === 3 || h.par === 4 || h.par === 5) byPar[h.par].push(h.score);
  }
  const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
  return { mix, holes: Object.values(mix).reduce((s, n) => s + n, 0), byPar: { 3: avg(byPar[3]), 4: avg(byPar[4]), 5: avg(byPar[5]) } };
}

export const rollingMean = (xs: number[], n = 5) =>
  xs.map((_, i) => { const w = xs.slice(Math.max(0, i - n + 1), i + 1); return w.reduce((s, x) => s + x, 0) / w.length; });
