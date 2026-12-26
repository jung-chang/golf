// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { defaultBag } from '../src/lib/clubs';
import { getCourse } from '../src/lib/courses';
import { emptyHole, holeScore, newRound, playedHoles, totalScore } from '../src/lib/round';
import { bearing, offset } from '../src/lib/geo';
import { Round } from '../src/schemas/round';
import type { HoleMap } from '../src/play/HoleMap';
import type { Fix } from '../src/play/useGeolocation';

const f = vi.hoisted(() => ({
  state: { rounds: {} as Record<string, Round>, bag: {} as ReturnType<typeof defaultBag>, syncStatus: 'synced', saveError: null as string | null },
  fix: null as Fix | null, map: {} as ComponentProps<typeof HoleMap>, listeners: new Set<() => void>(),
}));
const retry = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/store', async () => {
  const { useSyncExternalStore } = await import('react');
  return {
    useStore: (select: (s: typeof f.state) => unknown) => useSyncExternalStore(cb => { f.listeners.add(cb); return () => f.listeners.delete(cb); }, () => select(f.state)),
    getState: () => f.state,
    saveRound: (r: Round) => { f.state = { ...f.state, rounds: { ...f.state.rounds, [r.id]: r } }; f.listeners.forEach(cb => cb()); },
    retryLocalSave: retry, setActive: vi.fn(), deleteRound: vi.fn(),
  };
});
vi.mock('../src/play/useGeolocation', () => ({ useGeolocation: () => ({ fix: f.fix, error: f.fix ? null : 'denied', settledMs: 3000, inject: vi.fn() }), useWakeLock: vi.fn() }));
vi.mock('../src/play/HoleMap', () => ({ HoleMap: (p: ComponentProps<typeof HoleMap>) => {
  f.map = p;
  return <div aria-label="Course map">{p.pinCallout}{p.shotTags?.map((t, i) => <button key={i} aria-label={t.actionLabel} onClick={() => p.onSelectShot?.(t.shotId!)}>{t.text}</button>)}
    {p.editing && <button onClick={() => p.editing!.onMove('pos', offset(p.from, 90, 10))}>Move start on map</button>}
    {p.editing && <button onClick={() => {
      const from = p.editing!.start ?? p.from;
      p.onTap(offset(from, bearing(from, p.pin), 70));
    }}>Place ball stop</button>}
  </div>;
} }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), dismiss: vi.fn() }) }));
import { toast } from 'sonner';
import { Play } from '../src/play/Play';
import { RoundDetail } from '../src/golf/RoundDetail';

const course = getCourse('clearview-park')!, hole = course.holes[0];
let id: string, clock: number;
const current = () => f.state.rounds[id];
const advance = () => { clock += 1000; if (f.fix) f.fix = { ...f.fix, t: clock }; };
const fixAt = (pos: Fix['pos']) => { f.fix = { pos, acc: 3, t: clock }; };
beforeEach(() => {
  clock = 100_000; vi.spyOn(Date, 'now').mockImplementation(() => clock);
  const round = newRound(course, course.tees[0].id); id = round.id;
  f.state = { rounds: { [id]: round }, bag: defaultBag(), syncStatus: 'synced', saveError: null };
  f.listeners.clear(); retry.mockClear(); fixAt(hole.tees![round.teeId].pos);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('explicit tracking on the course', () => {
  it('shows stock yardage, persists a pending club change through reload, and saves once', () => {
    const view = render(<Play roundId={id} />);
    fireEvent.click(screen.getByRole('button', { name: /Choose club/ }));
    const driver = f.state.bag.clubs.find(c => c.id === 'dr')!;
    fireEvent.click(screen.getByRole('button', { name: `${driver.name}, stock ${driver.stock} yards` }));
    fireEvent.click(screen.getByRole('button', { name: /Start shot/ }));
    expect(holeScore(current().holes[1])).toBe(0);
    const start = current().holes[1].pendingShot!.pos;
    fireEvent.click(screen.getByRole('button', { name: /Choose club/ }));
    const wedge = f.state.bag.clubs.find(c => c.id === 'pw')!;
    fireEvent.click(screen.getByRole('button', { name: `${wedge.name}, stock ${wedge.stock} yards` }));
    view.unmount(); f.state.rounds[id] = Round.parse(JSON.parse(JSON.stringify(current())));
    advance(); fixAt(hole.green.center); render(<Play roundId={id} />);
    expect(screen.getByRole('button', { name: /Save here.*Tracking PW shot/i })).toBeTruthy();
    expect(screen.queryByRole('spinbutton', { name: 'Putt count' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Save here.*Tracking/ }));
    expect(current().holes[1].shots).toHaveLength(1);
    expect(current().holes[1].shots[0]).toMatchObject({ club: 'pw', pos: start, end: hole.green.center });
    fireEvent.click(screen.getByRole('button', { name: /Start shot/ }));
    expect(current().holes[1].pendingShot).toBeUndefined();
  });
  it('saves a chip explicitly, enters putts through the club button, and supports six putts', () => {
    f.state.bag.clubs = f.state.bag.clubs.filter(c => c.id !== 'pt'); // Putting stays available with a custom bag.
    fixAt(offset(hole.green.center, 180, 20));
    const view = render(<Play roundId={id} />);
    fireEvent.click(screen.getByRole('button', { name: /Start shot/ }));
    advance(); fixAt(hole.green.center); view.rerender(<Play roundId={id} />);
    expect(screen.getByRole('button', { name: /Save here/ })).toBeTruthy();
    expect(f.map.view).toBe('hole');
    fireEvent.click(screen.getByRole('button', { name: /Choose club/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Putter, enter putts' }));
    expect(current().holes[1].pendingShot).toBeTruthy();
    expect(current().holes[1].shots).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Close sheet' }));
    fireEvent.click(screen.getByRole('button', { name: /Save here/ }));
    expect(current().holes[1].shots).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /Choose club/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Putter, enter putts' }));
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Edit putt count' }), { target: { value: '6' } });
    advance(); fireEvent.click(screen.getByRole('button', { name: 'Finish hole' }));
    expect(current().holes[1]).toMatchObject({ putts: 6, completed: true });
    expect(current().holes[1].shots[0].end).toEqual(hole.green.center);
    expect(current().current).toBe(2);
  });
  it('records missing GPS without fabricating endpoints and exposes local save retry', () => {
    f.fix = null; f.state.saveError = 'disk full';
    render(<Play roundId={id} />);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' })); expect(retry).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: /Start shot/ }));
    expect(screen.getByRole('status', { name: 'Tracking status' }).textContent).toContain('without a GPS finish');
    fireEvent.click(screen.getByRole('button', { name: 'Next hole, 2' }));
    expect(current().current).toBe(1);
    advance(); fireEvent.click(screen.getByRole('button', { name: /Save stroke/ }));
    expect(current().holes[1].shots[0]).toMatchObject({ pos: null, end: null, origin: 'manual' });
    expect(holeScore(current().holes[1])).toBe(1);
    expect(screen.getByText('1 shot recorded · 1 with missing map points')).toBeTruthy();
    expect(f.map.shotTags).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Edit shots' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit shot 1, Driver' }));
    const start = hole.tees![current().teeId].pos;
    const end = offset(start, bearing(start, hole.green.center), 180);
    expect(screen.getByRole('button', { name: 'Set Start' }).getAttribute('aria-pressed')).toBe('true');
    act(() => f.map.onTap(start));
    expect(screen.getByRole('button', { name: 'Set Finish' }).getAttribute('aria-pressed')).toBe('true');
    act(() => f.map.onTap(end));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(current().holes[1].shots).toMatchObject([{ pos: start, end }]);
    expect(holeScore(current().holes[1])).toBe(1);
    expect(screen.queryByText(/missing map points/)).toBeNull();
  });
  it('explains when yardages are available but the fix is too imprecise to mark a shot', () => {
    f.fix = { pos: hole.green.center, acc: 18, t: clock };
    render(<Play roundId={id} />);
    expect(f.map.here).toEqual(hole.green.center);
    expect(screen.getByRole('status', { name: 'Tracking status' }).textContent).toContain('GPS too imprecise for shots');
    fireEvent.click(screen.getByRole('button', { name: /Start shot/ }));
    expect(current().holes[1].pendingShot?.pos).toBeNull();
  });
  it('draws a missed Marine Park shot from the previous finish without GPS', () => {
    const marine = getCourse('marine-park')!, start = marine.holes[0].tees!.white.pos;
    const stop = offset(start, 0, 100), finish = offset(stop, 0, 80);
    const first = { id: 'one', club: 'dr', pos: start, end: stop, acc: 4, t: clock, mishit: false };
    f.state.rounds[id] = { ...newRound(marine, 'white'), id, holes: { 1: { ...emptyHole(), shots: [first], log: ['shot'] } } };
    f.fix = null;
    render(<Play roundId={id} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add missed shot' }));
    expect(f.map.editing).toMatchObject({ start: stop, end: null, active: 'end' });
    act(() => f.map.onTap(finish));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel editing' }));
    expect(current().holes[1].shots).toEqual([first]);
    fireEvent.click(screen.getByRole('button', { name: 'Add missed shot' }));
    act(() => f.map.onTap(finish));
    expect(screen.getByText('Start is at the previous finish.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    act(() => f.map.onTap(start));
    expect(f.map.editing).toMatchObject({ start, end: finish });
    fireEvent.click(screen.getByRole('button', { name: 'Use previous finish as start' }));
    expect(f.map.editing).toMatchObject({ start: stop, end: finish, active: 'end' });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(current().holes[1].shots).toMatchObject([first, { pos: stop, end: finish, startSource: 'last-finish', origin: 'manual' }]);
    expect(holeScore(current().holes[1])).toBe(2);
  });
  it('adjusts the GPS finish without moving the default start of a missed shot', () => {
    const tee = hole.tees![current().teeId].pos;
    const stop = offset(tee, 0, 100), gps = offset(stop, 0, 80), finish = offset(gps, 90, 8);
    const first = { id: 'one', club: 'dr', pos: tee, end: stop, acc: 3, t: clock, mishit: false };
    f.state.rounds[id] = { ...current(), holes: { 1: { ...emptyHole(), shots: [first], log: ['shot'] } } };
    fixAt(gps);
    render(<Play roundId={id} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add missed shot' }));
    expect(f.map.editing).toMatchObject({ start: stop, end: gps, active: 'end' });
    act(() => f.map.onTap(finish));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(current().holes[1].shots).toMatchObject([first, { pos: stop, end: finish, startSource: 'last-finish' }]);
  });
  it('opens a missed shot in the same editor and lets the club change before saving', () => {
    const tee = hole.tees![current().teeId].pos;
    fixAt(offset(tee, 0, 90));
    render(<Play roundId={id} />);
    fireEvent.click(screen.getByRole('button', { name: /Edit missed .*shot/ }));
    expect(screen.getByRole('dialog', { name: 'Edit hole 1' })).toBeTruthy();
    expect(current().holes[1]).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Change shot club' }));
    fireEvent.click(screen.getByRole('button', { name: 'LW, stock 75 yards' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(current().holes[1].shots[0]).toMatchObject({ club: 'lw', pos: tee, end: f.fix!.pos, origin: 'recovered' });
    expect(screen.queryByRole('button', { name: /Edit missed .*shot/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Start shot/ }));
    expect(current().holes[1].pendingShot).toBeUndefined();
    advance(); fireEvent.click(screen.getByRole('button', { name: /Start shot/ }));
    expect(current().holes[1].pendingShot!.pos).toEqual(f.fix!.pos);
    expect(current().holes[1].shots).toHaveLength(1);
  });
  it('edits a completed hole visually without changing its neighbors, completion, or active hole', () => {
    const tee = hole.tees![current().teeId].pos;
    const first = { id: 'one', club: 'dr', pos: tee, end: offset(tee, 0, 150), acc: 3, t: clock, mishit: false };
    const second = { ...first, id: 'two', club: 'pw', pos: first.end, end: hole.green.center };
    f.state.rounds[id] = { ...current(), current: 2, holes: { 1: { ...emptyHole(), shots: [first, second], completed: true, putts: 6, log: ['shot', 'shot', 'putt', 'putt', 'putt', 'putt', 'putt', 'putt'] } } };
    render(<Play roundId={id} />);
    fireEvent.click(screen.getByRole('button', { name: /Hole 2.*scorecard/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Hole 1, 8$/ }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit shot 1, Driver' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Move start on map' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(current().holes[1].shots[0].pos).not.toEqual(tee);
    expect(current().holes[1].shots[0].end).toEqual(first.end);
    expect(current().holes[1].shots[1]).toEqual({ ...second, id: 'two' });
    expect(current().holes[1]).toMatchObject({ completed: true, putts: 6 });
    expect(current().current).toBe(2);
  });
  it('leaves a hole without putts out of the score, and finishes it later without moving you', () => {
    const view = render(<Play roundId={id} />);
    fireEvent.click(screen.getByRole('button', { name: /Start shot/ }));
    advance(); fixAt(hole.green.center); view.rerender(<Play roundId={id} />);
    fireEvent.click(screen.getByRole('button', { name: /Save here/ }));
    expect(playedHoles(current())).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Next hole, 2' }));
    expect(toast).toHaveBeenCalledWith("Hole 1 isn't finished", expect.anything());
    fireEvent.click(screen.getByRole('button', { name: /Hole 2.*scorecard/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Hole 1, not finished' }));
    fireEvent.click(screen.getByRole('button', { name: 'Finish hole' }));
    expect(current()).toMatchObject({ current: 2, holes: { 1: { completed: true, putts: 2 } } });
    expect(totalScore(current())).toBe(3);
  });
  it('adds and undoes a penalty, and cancels and restores a shot, from the main screen', () => {
    render(<Play roundId={id} />);
    const undo = () => act(() => (vi.mocked(toast).mock.lastCall![1] as unknown as { action: { onClick: () => void } }).action.onClick());
    fireEvent.click(screen.getByRole('button', { name: 'Penalty' }));
    expect(current().holes[1]).toMatchObject({ penalties: 1, log: ['pen'] });
    undo(); expect(current().holes[1]).toMatchObject({ penalties: 0, log: [] });
    advance(); fireEvent.click(screen.getByRole('button', { name: /Start shot/ }));
    const shot = current().holes[1].pendingShot;
    fireEvent.click(screen.getByRole('button', { name: 'Cancel shot' }));
    expect(current().holes[1].pendingShot).toBeUndefined();
    undo(); expect(current().holes[1].pendingShot).toEqual(shot);
  });
  it('offers the forgotten chip while entering putts, and keeps it before them', () => {
    const stop = offset(hole.green.center, 180, 40);
    const first = { id: 'one', club: 'dr', pos: hole.tees![current().teeId].pos, end: stop, acc: 3, endAcc: 3, t: clock, mishit: false };
    f.state.rounds[id] = { ...current(), holes: { 1: { ...emptyHole(), trackingVersion: 2, shots: [first], log: ['shot'] } } };
    fixAt(hole.green.center);
    render(<Play roundId={id} />);
    fireEvent.click(screen.getByRole('button', { name: 'Putts' }));
    fireEvent.click(screen.getByRole('button', { name: /Missed shot\?.*Add/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Putts, one fewer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Finish hole' }));
    expect(current().holes[1]).toMatchObject({ completed: true, putts: 1, log: ['shot', 'shot', 'putt'], shots: [first, { pos: stop, end: hole.green.center }] });
  });
  it('fills in a hole that was never recorded after the round is over', async () => {
    f.state.rounds[id] = { ...current(), done: true };
    render(<RoundDetail id={id} />);
    fireEvent.click(screen.getByRole('button', { name: 'Hole 5, no score' }));
    await screen.findByRole('dialog', { name: 'Edit hole 5' });
    for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole('button', { name: 'Strokes, one more' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(totalScore(current())).toBe(4);
  });
  it('rejects an editor save if the same hole changed during editing', () => {
    f.fix = null;
    render(<Play roundId={id} />);
    fireEvent.click(screen.getByRole('button', { name: 'Hole 1, scorecard' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit hole 1' }));
    fireEvent.click(screen.getByRole('button', { name: '+ Add shot' }));
    expect(screen.getByRole('button', { name: 'All shots' })).toBeTruthy(); // Missing GPS still has a route back to the overview.
    act(() => { f.state = { ...f.state, rounds: { [id]: { ...current(), holes: { 1: { ...emptyHole(), penalties: 1, log: ['pen'] } } } } }; f.listeners.forEach(cb => cb()); });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(screen.getByRole('alert').textContent).toMatch(/This hole changed/);
    expect(current().holes[1].penalties).toBe(1);
    expect(current().holes[1].shots).toHaveLength(0);
  });
  it('keeps the top widget to three distinct navigation and scorecard buttons', () => {
    render(<Play roundId={id} />);
    const nav = screen.getByRole('navigation', { name: 'Hole navigation' });
    expect(within(nav).getAllByRole('button')).toHaveLength(3);
    expect(nav.textContent).toContain('Par 4');
    expect(nav.textContent).not.toMatch(/thru|White tees/);
    expect(screen.queryByRole('button', { name: /Add shot manually|Add short shot|Hole tools/ })).toBeNull();
    expect(f.map).not.toHaveProperty('onLongPress');
    fireEvent.click(screen.getByRole('button', { name: 'Previous hole, 18' }));
    expect(current().current).toBe(18);
    fireEvent.click(screen.getByRole('button', { name: 'Next hole, 1' }));
    expect(current().current).toBe(1);
  });
  it('recovers several missed shots by tapping remembered ball stops, without auto-saving a single long drive', () => {
    fixAt(hole.green.center);
    render(<Play roundId={id} />);
    fireEvent.click(screen.getByRole('button', { name: /Review missing shots/ }));
    expect(current().holes[1]).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Place ball stop' }));
    fireEvent.click(screen.getByRole('button', { name: 'Place ball stop' }));
    fireEvent.click(screen.getByRole('button', { name: 'Undo last ball stop' }));
    fireEvent.click(screen.getByRole('button', { name: 'Place ball stop' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review shots' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    const shots = current().holes[1].shots;
    expect(shots).toHaveLength(3);
    expect(shots[0].end).toEqual(shots[1].pos);
    expect(shots[1].end).toEqual(shots[2].pos);
    expect(shots[2].end).toEqual(hole.green.center);
    expect(shots[2].endAcc).toBe(3);
    expect(shots.every(s => s.origin === 'recovered')).toBe(true);
    expect(holeScore(current().holes[1])).toBe(3);
  });
  it('keeps tracking and shot editing to two primary buttons with a single-line save distance', () => {
    const view = render(<Play roundId={id} />);
    const bar = view.container.querySelector('[data-tracking-bar]')!;
    expect(within(bar as HTMLElement).getAllByRole('button')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /Save.*putts|Shot saved/ })).toBeNull();
    const start = screen.getByRole('button', { name: /Start shot/ });
    expect(start.querySelector('[data-slot="recording-indicator"]')).toBeNull();
    fireEvent.click(start);
    advance(); fixAt(offset(f.fix!.pos, 0, 96 / 1.0936133)); view.rerender(<Play roundId={id} />);
    const save = screen.getByRole('button', { name: /Save here.*Tracking/ });
    expect(save.querySelector('[data-slot="recording-indicator"]')?.getAttribute('aria-hidden')).toBe('true');
    expect(save.textContent).toBe('Save here · 96 yd');
    expect(save.querySelector('br')).toBeNull();
    expect(view.container.querySelector('[data-tracking-bar]')!.querySelectorAll('button')).toHaveLength(2);
    fireEvent.click(save);
    expect(screen.getByRole('button', { name: /Start shot/ }).querySelector('[data-slot="recording-indicator"]')).toBeNull();
  });
  it('opens a finished round directly in the same editable map and club/save row', async () => {
    const pos = hole.tees![current().teeId].pos;
    f.state.rounds[id] = { ...current(), done: true, current: 8, holes: { 1: { ...emptyHole(), completed: true, putts: 6, shots: [{ id: 'old', club: 'dr', pos, end: hole.green.center, acc: 3, t: clock, mishit: false }], log: ['shot', 'putt', 'putt', 'putt', 'putt', 'putt', 'putt'] } } };
    const view = render(<RoundDetail id={id} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit hole 1 · map & shots' }));
    await screen.findByRole('dialog', { name: 'Edit hole 1' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit shot 1, Driver' })[0]);
    expect(view.container.querySelector('[data-editor-bar]')!.querySelectorAll('button')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Change shot club' }));
    fireEvent.click(screen.getByRole('button', { name: 'PW, stock 125 yards' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(current()).toMatchObject({ done: true, current: 8, holes: { 1: { completed: true, putts: 6 } } });
    expect(current().holes[1].shots[0].club).toBe('pw');

    fireEvent.click(screen.getByRole('button', { name: 'Edit hole 1 · map & shots' }));
    await screen.findByRole('dialog', { name: 'Edit hole 1' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit shot 1, PW' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Move start on map' }));
    expect(f.map.editing?.start).not.toEqual(pos);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel editing' }));
    expect(screen.queryByRole('dialog', { name: 'Edit hole 1' })).toBeNull();
    expect(current().holes[1].shots[0].pos).toEqual(pos);
  });
  it('frames partial shots and lets both ends of a shared ball stop be placed from a finished round', async () => {
    const tee = hole.tees![current().teeId].pos;
    const towardGreen = bearing(tee, hole.green.center);
    const start = offset(tee, towardGreen, 40);
    const stop = offset(tee, towardGreen, 70);
    const finish = offset(tee, towardGreen, 100);
    f.fix = null;
    f.state.rounds[id] = { ...current(), done: true, holes: { 1: {
      ...emptyHole(), completed: true, pin: finish, log: ['shot', 'shot', 'holed'],
      shots: [
        { club: 'sw', pos: start, end: null, acc: 3, t: clock, mishit: false },
        { id: 'two', club: 'sw', pos: null, end: finish, acc: 0, t: clock, mishit: false },
      ],
    } } };

    render(<RoundDetail id={id} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit hole 1 · map & shots' }));
    await screen.findByRole('dialog', { name: 'Edit hole 1' });
    expect(f.map.here).toBeNull();
    expect(f.map.focusPoints).toEqual(expect.arrayContaining([start, finish]));
    expect(f.map.shotTags).toMatchObject([{ pos: start, text: '1' }, { pos: finish, text: '2 · Finish' }]);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel editing' }));

    fireEvent.click(screen.getByRole('button', { name: 'Edit hole 1, shot 1, SW, Finish missing' }));
    await screen.findByRole('dialog', { name: 'Edit hole 1' });
    expect(screen.getByRole('button', { name: 'Set Finish' }).getAttribute('aria-pressed')).toBe('true');
    expect(f.map.focusPoints).toContainEqual(start);
    act(() => f.map.onTap(stop));

    fireEvent.click(screen.getByRole('button', { name: 'All shots' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit shot 2, SW' })[0]);
    expect(screen.getByRole('button', { name: 'Set Start' }).getAttribute('aria-pressed')).toBe('true');
    expect(f.map.focusPoints).toEqual([stop, finish]);
    act(() => f.map.onTap(stop));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(current().holes[1].shots).toMatchObject([{ pos: start, end: stop }, { pos: stop, end: finish }]);
    expect(current().holes[1].log).toEqual(['shot', 'shot', 'holed']);
    expect(holeScore(current().holes[1])).toBe(2);
    expect(screen.queryByRole('button', { name: /Edit hole 1, shot .*missing/ })).toBeNull();
  });
});
