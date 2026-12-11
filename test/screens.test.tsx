// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { defaultBag } from '../src/lib/clubs';
import { newRound, emptyHole } from '../src/lib/round';
import { getCourse } from '../src/lib/courses';
import type { Round } from '../src/schemas/round';
import type { Fix } from '../src/play/useGeolocation';

const fixture = vi.hoisted(() => ({
  state: { rounds: {} as Record<string, Round>, bag: {} as ReturnType<typeof defaultBag>, owner: 'golfer@example.test', loaded: true, initialSynced: false, syncStatus: 'pending', activeId: null, pending: 0 },
  member: { email: 'golfer@example.test', name: 'Golfer', homeCourse: 'CLR', handicap: 12.4 as number | null, showHandicap: false, notifyGames: true },
  failGames: false,
  fix: null as Fix | null,
}));
const apiMock = vi.hoisted(() => vi.fn());
const saveBagMock = vi.hoisted(() => vi.fn());
const saveRoundMock = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/api', () => ({ api: apiMock, SIGNED_OUT: 'signed-out', ACCOUNT_CHANGED: 'account-changed' }));
vi.mock('../src/lib/store', () => ({ getState: () => fixture.state, useStore: (select: (s: typeof fixture.state) => unknown) => select(fixture.state), load: vi.fn(async () => {}), sync: vi.fn(async () => {}), setActive: vi.fn(), startRound: vi.fn(), saveRound: saveRoundMock, saveBag: saveBagMock }));
vi.mock('../src/play/HoleMap', () => ({ HoleMap: (p: { pinCallout?: React.ReactNode }) => <div aria-label="Course map">{p.pinCallout}</div>, labelAt: vi.fn() }));
vi.mock('../src/play/useGeolocation', () => ({ useGeolocation: () => ({ fix: fixture.fix, error: fixture.fix ? null : 'Location permission denied', inject: vi.fn() }), useWakeLock: vi.fn() }));
const toastMock = vi.hoisted(() => ({ success: vi.fn(), message: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', async (orig) => ({ ...(await orig<typeof import('sonner')>()), toast: toastMock }));
vi.mock('../src/lib/elevation', () => ({ elevationFt: async () => null, playsLike: (yards: number) => yards }));
vi.mock('../src/lib/push', () => ({ pushSupported: () => false, pushEnabled: async () => false, needsInstall: () => false, enablePush: vi.fn(), disablePush: vi.fn() }));
vi.mock('../src/lib/theme', () => ({ useTheme: () => 'light', useResolvedTheme: () => 'light', setTheme: vi.fn() }));
import { Profile } from '../src/features/profile/Profile';
import { Games } from '../src/features/games/Games';
import { RoundDetail } from '../src/golf/RoundDetail';
import { BagView } from '../src/golf/Bag';


beforeEach(() => {
  fixture.state = { rounds: {}, bag: defaultBag(), owner: fixture.member.email, loaded: true, initialSynced: false, syncStatus: 'pending', activeId: null, pending: 0 };
  fixture.member.handicap = 12.4;
  fixture.failGames = false;
  fixture.fix = null;
  saveBagMock.mockReset().mockImplementation((bag) => { fixture.state.bag = bag; });
  saveRoundMock.mockClear();
  apiMock.mockReset().mockImplementation(async (path, init) => {
    if (path === '/me') {
      if (init?.method === 'PUT') fixture.member = { ...fixture.member, ...init.body };
      return { ...fixture.member };
    }
    if (path === '/members') return [{ ...fixture.member }];
    if (path.startsWith('/games')) {
      if (fixture.failGames) throw new Error('Unavailable');
      return [];
    }
    return {};
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('profile and game recovery', () => {
  it('does not erase a saved handicap while the first round sync is incomplete', async () => {
    render(<Profile />);
    await screen.findByRole('button', { name: /Golfer.*Edit/ });
    await act(async () => {});
    expect(apiMock.mock.calls.filter(([path, init]) => path === '/me' && init?.method === 'PUT')).toHaveLength(0);
    expect(screen.getAllByText('12.4').length).toBeGreaterThan(0);
  });
  it('publishes an estimate only after complete synced history is available', async () => {
    const view = render(<Profile />);
    await screen.findByRole('button', { name: /Golfer.*Edit/ });
    const course = getCourse('clearview-park')!;
    const base = newRound(course, course.tees[0].id);
    fixture.state = { ...fixture.state, initialSynced: true, syncStatus: 'synced', rounds: Object.fromEntries([1, 2, 3].map((n) => {
      const round = { ...base, id: `round-${n}`, done: true, date: `2026-10-0${n}T12:00:00.000Z`,
        holes: Object.fromEntries(Object.entries(base.pars).map(([hole, par]) => [hole, { ...emptyHole(), putts: 2, adj: par - 1 }])) };
      return [round.id, round];
    })) };
    view.rerender(<Profile />);
    await waitFor(() => expect(apiMock.mock.calls.some(([path, init]) => path === '/me' && init?.method === 'PUT' && typeof init.body.handicap === 'number' && init.member === fixture.member.email)).toBe(true));
  });
  it('replaces a failed game load with an inline retry that can recover', async () => {
    fixture.failGames = true;
    render(<Games />);
    await screen.findByRole('alert');
    expect(screen.queryByLabelText('Loading')).toBeNull();
    fixture.failGames = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('Nothing planned');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('past rounds', () => {
  it('lists imported and tracked rounds under Past, by month', async () => {
    fixture.state = { ...fixture.state, bag: { ...defaultBag(), importedRounds: [{ id: 'b1', course: 'Example Golf Course', time: Date.parse('2026-06-14T16:00:00Z'), holes: 18, score: 88, toPar: 16 }] } };
    render(<Games view="past" />);
    const row = await screen.findByRole('link', { name: /Example.*88/ });
    expect(row.getAttribute('href')).toBe('#golf/round/b1');
    expect(screen.getByText('June 2026')).toBeTruthy();
  });
});

describe('an imported round', () => {
  const timestamp = 1720000000000;
  const birdiesArchive = (score: number) => ({ myData: {
    activityData: { rounds: [{
      id: 'b1', clubId: { id: 'c1' }, timestamp, strokes: score, score: score - 4, holeStrokes: [score],
      shotEntries: [{ timestamp, holeNumber: 1, distanceInYards: 152,
        stickTypeAndNumber: { type: 'IRON', number: '7' },
        startPoint: { longitude: -73, latitude: 40 }, endPoint: { longitude: -73, latitude: 40.001 },
      }],
    }] },
    clubData: { playedClubs: [{ clubId: 'c1', name: 'Example Golf Course' }] },
  } });

  it('links to the official download and updates the same scorecard on re-import', async () => {
    render(<BagView />);
    expect(screen.getByRole('link', { name: 'Download from 18Birdies' }).getAttribute('href')).toBe('https://18birdies.com/download-account-data/');
    const importRound = async (score: number) => {
      const file = new File([], 'account.json', { type: 'application/json' });
      Object.defineProperty(file, 'text', { value: async () => JSON.stringify(birdiesArchive(score)) });
      await act(async () => fireEvent.change(screen.getByLabelText(/Import 18Birdies JSON/), { target: { files: [file] } }));
    };
    await importRound(5);
    await importRound(4);
    expect(saveBagMock).toHaveBeenCalledTimes(2);
    expect(fixture.state.bag.importedRounds).toMatchObject([{ id: 'b1', score: 4, holeScores: { 1: 4 } }]);
  });

  function enterBirdiesSignIn() {
    fireEvent.click(screen.getByRole('button', { name: /Sync from 18Birdies/ }));
    const email = screen.getByLabelText<HTMLInputElement>('18Birdies email');
    const password = screen.getByLabelText<HTMLInputElement>('18Birdies password');
    fireEvent.change(email, { target: { value: 'golfer@example.test' } });
    fireEvent.change(password, { target: { value: '<your-password>' } });
    fireEvent.click(screen.getByRole('button', { name: 'Import history' }));
    expect(email.value).toBe('');
    expect(password.value).toBe('');
  }

  it('downloads rounds and shots directly and imports the same IDs on repeat sync', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ token: '<your-token>' }))
      .mockResolvedValueOnce(Response.json(birdiesArchive(5)))
      .mockResolvedValueOnce(Response.json({ token: '<your-token>' }))
      .mockResolvedValueOnce(Response.json(birdiesArchive(4)));
    vi.stubGlobal('fetch', fetch);
    render(<BagView />);

    enterBirdiesSignIn();
    await waitFor(() => expect(saveBagMock).toHaveBeenCalledTimes(1));
    enterBirdiesSignIn();
    await waitFor(() => expect(saveBagMock).toHaveBeenCalledTimes(2));

    const [login, archive] = fetch.mock.calls;
    expect(login[0]).toBe('https://18birdies.com/usercentral/api/user/userLogin');
    expect(login[1]).toMatchObject({ method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'error' });
    expect(JSON.parse(login[1].body)).toEqual({ account: 'golfer@example.test', password: '<your-password>' });
    expect(archive[0]).toBe('https://18birdies.com/usercentral/api/user/getMyData');
    expect(archive[1]).toMatchObject({ headers: { Token: '<your-token>' }, body: '{}' });
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(fixture.state.bag.importedRounds).toMatchObject([{ id: 'b1', course: 'Example Golf Course', score: 4, holeScores: { 1: 4 } }]);
    expect(fixture.state.bag.importedShots).toMatchObject([{ id: `18birdies:b1:1:${timestamp}:7i`, course: 'Example Golf Course', yards: 152 }]);
  });

  it('aborts a cancelled import and ignores a late archive', async () => {
    let finish!: (response: Response) => void;
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ token: '<your-token>' }))
      .mockReturnValueOnce(new Promise<Response>((resolve) => { finish = resolve; }));
    vi.stubGlobal('fetch', fetch);
    render(<BagView />);
    enterBirdiesSignIn();
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(fetch.mock.calls[1][1].signal.aborted).toBe(true);
    await act(async () => finish(Response.json(birdiesArchive(5))));
    expect(saveBagMock).not.toHaveBeenCalled();
  });

  it('shows its scorecard and each hole\'s shots', () => {
    const time = Date.parse('2026-06-14T16:00:00Z');
    fixture.state = { ...fixture.state, bag: { ...defaultBag(),
      importedRounds: [{ id: 'b1', course: 'Example Golf Course', time, holes: 2, score: 9, toPar: 1, holeScores: { 1: 5, 2: 4 } }],
      importedShots: [{ id: '18birdies:b1:1:1:7i', club: '7i', course: 'Example Golf Course', hole: 1, time, start: [-73, 40], end: [-73, 40.001], yards: 152 }] } };
    render(<RoundDetail id="b1" />);
    expect(screen.getByRole('heading', { name: 'Example' })).toBeTruthy();
    expect(screen.getByText('Hole by hole')).toBeTruthy();
    expect(screen.getByText('152 y')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Delete round/ })).toBeNull(); // imports are read-only
  });
});

describe('opening golf with no server answer', () => {
  it('offers the saved copy of the account last signed in on this phone', async () => {
    const { LoadError } = await import('../src/components/data-status');
    render(<LoadError message="Can't reach the server. Your round is saved on this phone." savedMember="kevin@example.test" />);
    expect(screen.getByRole('button', { name: "Open kevin's saved golf" })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});
