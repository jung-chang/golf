import { describe, expect, it } from 'vitest';
import { clubLog, dispersionPoint, readBirdiesShots } from '../src/lib/club-log';

const shot = {
  timestamp: 1720000000000, holeNumber: 1, distanceInYards: 124,
  stickTypeAndNumber: { type: 'IRON', number: '7' },
  startPoint: { longitude: -73, latitude: 40 }, endPoint: { longitude: -72.999, latitude: 40.001 },
};
const golf = {
  activityData: { rounds: [{
    id: 'round-1', clubId: { id: 'course-1' }, timestamp: shot.timestamp,
    score: 3, strokes: 7, holeStrokes: [7, null, 0],
    shotEntries: [shot, shot, { ...shot, endPoint: null }],
  }] },
  playedClubs: [{ clubId: 'course-1', name: 'Example Golf Course' }],
};

describe('club log', () => {
  it('reads both export formats and deduplicates shot entries', () => {
    const result = readBirdiesShots({ golf });
    expect(readBirdiesShots({ myData: { activityData: golf.activityData, clubData: { playedClubs: golf.playedClubs } } })).toEqual(result);
    expect(result.rounds).toMatchObject([{ score: 7, toPar: 3, holes: 1, holeScores: { 1: 7 } }]);
    expect(result.shots).toMatchObject([{ club: '7i', course: 'Example Golf Course', yards: 124 }]);
    expect(clubLog([], result.shots)).toMatchObject([{ source: '18Birdies' }]);
  });

  it('plots an eastward finish to the right of a northward reference', () => {
    const [entry] = clubLog([], readBirdiesShots({ golf }).shots);
    expect(dispersionPoint(entry)).toBeNull();
    const [right, forward] = dispersionPoint({ ...entry, reference: [-73, 40.01] })!;
    expect(right).toBeGreaterThan(0);
    expect(forward).toBeGreaterThan(0);
  });
});
