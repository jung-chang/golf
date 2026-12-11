// Games: Upcoming (today first, then the ones you're in) and Past: every group game and every round you've played,
// tracked here or imported. Tap a game for the whole game, a round for its scorecard.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarSearch, Flag, History, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Empty, IconAction, PageHeader } from '@/components/page';
import { LoadError } from '@/components/data-status';
import { Button, buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api } from '@/lib/api';
import { badgesChanged, closeSheet, openSheet, useOnResume } from '@/lib/nav';
import { nyToday } from '@/lib/nyc';
import { load as loadRounds, useStore } from '@/lib/store';
import { playedRounds } from '@/lib/history';
import { StartRound } from '@/golf/StartRound';
import { SyncStatus } from '@/components/data-status';
import { cn } from '@/lib/utils';
import type { Game, GameTime, Member } from '@/schemas/group';
import { GameRow, GameSheet, type GameActions } from './GameSheet';
import { phase } from './label';
import { RoundRow } from './RoundRow';

type Tab = 'upcoming' | 'past';

export function Games({ focusId, view = 'upcoming' }: { focusId?: string; view?: Tab }) {
  const [games, setGames] = useState<Game[] | null>(null);
  const [past, setPast] = useState<Game[] | null>(null);
  const [tab, setTab] = useState<Tab>(view);
  // The URL says which list (#games or #games/past); an open game sheet (#games/<id>) keeps the list underneath.
  useEffect(() => { if (!focusId) setTab(view); }, [view, focusId]);
  const showTab = (t: Tab) => { setTab(t); location.replace(`#games${t === 'past' ? '/past' : ''}`); };
  const [starting, setStarting] = useState(false);
  const rounds = useStore((s) => s.rounds);
  const imported = useStore((s) => s.bag.importedRounds);
  const roundsLoaded = useStore((s) => s.loaded);
  const playing = useStore((s) => !!s.activeId && !s.rounds[s.activeId]?.done);
  const played = useMemo(() => playedRounds(rounds, imported), [rounds, imported]);
  const [me, setMe] = useState<Member | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pastError, setPastError] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    Promise.all([api<Game[]>('/games'), api<Member>('/me')])
      .then(([g, m]) => { setGames(g); setMe(m); })
      .catch(() => setError("Your games couldn't load. Check your connection and try again."));
    api<Member[]>('/members').then(setMembers).catch(() => {});
  }, []);
  const loadPast = useCallback(() => {
    setPastError(null);
    api<Game[]>('/games?past=1').then((g) => setPast(g.reverse())).catch(() => setPastError("Your past games couldn't load. Try again."));
  }, []);

  useEffect(load, [load]);
  useEffect(() => { void loadRounds(); }, []); // your own rounds, for "Resume my round"
  useOnResume(load);
  useEffect(() => { if (tab === 'past' && !past && !pastError) loadPast(); }, [tab, past, pastError, loadPast]);

  const today = nyToday();
  const live = !!games?.some((g) => phase(g, today) === 'today');
  // On round day the leaderboard moves; keep it fresh while the screen is open.
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(load, 60_000);
    return () => clearInterval(timer);
  }, [live, load]);

  // A link to an older game (#games/<id>) than the list holds: look in the past ones.
  const focused = focusId ? games?.find((g) => g.id === focusId) ?? past?.find((g) => g.id === focusId) : undefined;
  useEffect(() => { if (focusId && games && !focused && !past && !pastError) loadPast(); }, [focusId, games, focused, past, pastError, loadPast]);

  const replace = (g: Game) => {
    setGames((gs) => gs?.map((x) => (x.id === g.id ? g : x)) ?? null);
    setPast((gs) => gs?.map((x) => (x.id === g.id ? g : x)) ?? null);
  };

  const call = async (path: string, body: unknown, method = 'PUT') => {
    try {
      const g = await api<Game>(path, { method, body });
      if (g.status === 'cancelled') setGames((gs) => gs?.filter((x) => x.id !== g.id) ?? null);
      else replace(g);
      badgesChanged();
      return g;
    } catch {
      toast.error("Couldn't save");
    }
  };

  const actions: GameActions = {
    rsvp: (game, status) => void call(`/games/${game.id}/rsvp`, { status }),
    book: (game: Game, t: GameTime, booked: boolean) => void call(`/games/${game.id}/book`, { teetime: t.teetime, booked }),
    checkIn: async (game) => !!(await call(`/games/${game.id}/checkin`, {})),
    cancel: async (game) => {
      if (!(await call(`/games/${game.id}`, { status: 'cancelled' }))) return;
      closeSheet('games');
      toast('Game cancelled', { action: { label: 'Undo', onClick: () => void call(`/games/${game.id}`, { status: 'open' }).then(load) } });
    },
  };

  const imIn = (g: Game) => !!me && g.players.some((p) => p.email === me.email && p.status === 'in');
  const of = (p: ReturnType<typeof phase>) => (games ?? []).filter((g) => phase(g, today) === p);
  const upcoming = of('upcoming');
  const sections = [
    { title: 'Today', list: of('today') },
    { title: 'Coming up', list: [...upcoming.filter(imIn), ...upcoming.filter((g) => !imIn(g))] },
  ].filter((s) => s.list.length);
  // Past: your rounds, plus the group games you didn't track a round for, newest first and by month.
  const tracked = new Set(played.flatMap((r) => (r.gameId ? [r.gameId] : [])));
  const history = [
    ...played.map((r) => ({ t: r.t, key: `r:${r.source}:${r.id}`, node: <RoundRow key={`r:${r.source}:${r.id}`} round={r} /> })),
    ...(past ?? []).filter((g) => !tracked.has(g.id)).map((g) => ({
      t: Date.parse(`${g.date}T12:00:00`), key: `g:${g.id}`,
      node: me ? <GameRow key={`g:${g.id}`} game={g} phase="played" me={me} onOpen={() => openSheet(`games/${g.id}`)} /> : null,
    })),
  ].sort((a, b) => b.t - a.t);
  const months = history.reduce<{ title: string; items: typeof history }[]>((acc, item) => {
    const title = new Date(item.t).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    if (acc.at(-1)?.title === title) acc.at(-1)!.items.push(item);
    else acc.push({ title, items: [item] });
    return acc;
  }, []);
  const findButton = <a href="#" className={cn(buttonVariants(), 'min-h-11 rounded-full px-5')}>Find a tee time</a>;

  return (
    <div className="pb-8">
      <PageHeader title="Games" actions={<>
        {!playing && <Button variant="outline" size="sm" className="mr-1 h-9 rounded-full" onClick={() => setStarting(true)}><Flag /> Start a round</Button>}
        <IconAction label="Refresh" onClick={() => (tab === 'past' ? loadPast() : load())}><RefreshCw className="size-5" /></IconAction>
      </>} />
      {(tab === 'upcoming' ? error : pastError) && <LoadError message={(tab === 'upcoming' ? error : pastError)!} retry={tab === 'upcoming' ? load : loadPast} />}
      {focusId && games && past && !focused && <LoadError message="This game is unavailable or has been cancelled." retry={() => closeSheet('games')} />}

      <Tabs value={tab} onValueChange={(v) => showTab(v as Tab)} className="px-4 pt-1">
        <TabsList className="h-10 w-full rounded-full">
          <TabsTrigger value="upcoming" className="rounded-full">Upcoming</TabsTrigger>
          <TabsTrigger value="past" className="rounded-full">Past</TabsTrigger>
        </TabsList>
      </Tabs>

      <div className="space-y-5 px-4 pt-4">
        {tab === 'upcoming' && (
          !games || !me ? (error ? null : <ListSkeleton />) : sections.length === 0 ? (
            <Empty icon={<CalendarSearch />} title="Nothing planned" action={findButton}>
              Find a tee time and propose it. Everyone gets a ping to say they're in.
            </Empty>
          ) : sections.map((s) => (
            <section key={s.title} className="space-y-2">
              <h2 className="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{s.title}</h2>
              {s.list.map((g) => <GameRow key={g.id} game={g} phase={phase(g, today)} me={me} onOpen={() => openSheet(`games/${g.id}`)} />)}
            </section>
          ))
        )}

        {tab === 'past' && (
          !roundsLoaded || (!past && !pastError) ? <ListSkeleton /> : history.length === 0 ? (
            <Empty icon={<History />} title="No rounds yet">
              Your rounds and the group's results land here. Start a round to track your score and shots, or import your 18Birdies history from You → My bag.
            </Empty>
          ) : (
            <>
              <SyncStatus />
              {months.map((m) => (
                <section key={m.title} className="space-y-2">
                  <h2 className="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{m.title}</h2>
                  {m.items.map((i) => i.node)}
                </section>
              ))}
            </>
          )
        )}
      </div>

      {me && (
        <GameSheet game={focused} phase={focused ? phase(focused, today) : 'upcoming'} me={me} members={members} actions={actions} onClose={() => closeSheet(tab === 'past' ? 'games/past' : 'games')} />
      )}
      <StartRound open={starting} onOpenChange={setStarting} />
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-2" aria-busy="true" aria-label="Loading">
      {[0, 1, 2].map((i) => <Skeleton key={i} className="h-[4.75rem] rounded-2xl" />)}
    </div>
  );
}
