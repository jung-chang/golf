import { describe, expect, it } from 'vitest';
import { getCourse } from '../src/lib/courses';
import { playedRounds, rollingMean, scoreMix } from '../src/lib/history';
import { emptyHole, newRound } from '../src/lib/round';

const course = getCourse('clearview-park')!;

function played(date: string, strokesOverPar: number) {
  const base = newRound(course, course.tees[0].id);
  const holes = Object.fromEntries(Object.entries(base.pars).map(([n, par], i) =>
    [n, { ...emptyHole(), putts: 2, adj: par - 2 + (i < strokesOverPar ? 1 : 0) }]));
  return { ...base, id: `r-${date}`, date: `${date}T16:00:00.000Z`, done: true, holes };
}

describe('played rounds', () => {
  it('merges tracked and imported rounds newest first, dropping an import of a tracked round', () => {
    const r = played('2026-10-03', 4);
    const par = Object.values(r.pars).reduce((s, p) => s + p, 0);
    const list = playedRounds({ [r.id]: r }, [
      { id: 'dup', course: course.name, time: Date.parse('2026-10-03T18:00:00Z'), holes: 18, score: par + 4, toPar: 4 },
      { id: 'old', course: course.name, time: Date.parse('2026-09-01T18:00:00Z'), holes: 18, score: par + 10, toPar: 10, holeScores: Object.fromEntries(course.holes.map((h) => [h.number, h.par])) },
    ]);
    expect(list.map((x) => x.id)).toEqual([r.id, 'old']);
    expect(list[0]).toMatchObject({ source: 'tracked', toPar: 4, putts: 36, puttHoles: 18 });
    // An imported card from an installed course gets that course's pars.
    expect(list[1].results[0]).toEqual({ hole: 1, par: course.holes[0].par, score: course.holes[0].par });
  });

  it('splits holes into birdie+, par, bogey and double+ and averages by par', () => {
    const [r] = playedRounds({ x: played('2026-10-03', 4) }, []);
    const { mix, holes } = scoreMix([r]);
    expect(holes).toBe(18);
    expect(mix).toEqual({ birdie: 0, par: 14, bogey: 4, double: 0 });
  });

  it('averages over a trailing window', () => {
    expect(rollingMean([2, 4, 6, 8], 2)).toEqual([2, 3, 5, 7]);
  });
});
