// Clubs: how far each club really goes (all clubs at a glance), then one club in detail:
// where the ball finishes (dispersion), distance over time, and every shot.
import { lazy, Suspense, useMemo, useState } from 'react';
import type uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { MapPin, Search, Target } from 'lucide-react';
import { Empty, PageHeader } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from '@/components/ui/drawer';
import { Input } from '@/components/ui/input';
import { clubLog, dispersionPoint, type ClubLogShot } from '@/lib/club-log';
import { MAX_SHOT_YD, PUTTER } from '@/lib/clubs';
import { go } from '@/lib/nav';
import { rollingMedian } from '@/lib/stats';
import { useStore } from '@/lib/store';
import { useResolvedTheme } from '@/lib/theme';
import type { Bag } from '@/schemas/round';
import { Chart } from './Chart';
import { MapBoundary } from '@/play/MapBoundary';

const ShotMap = lazy(() => import('./ClubShotMap'));
const date = (time: number) => new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const yd = (yards: number | null | undefined) => (yards == null ? '–' : `${Math.round(yards)}`);
const PAGE = 20;

/** The value below which `p` of the sorted values fall. */
const pct = (sorted: number[], p: number) => {
  const i = (sorted.length - 1) * p;
  return sorted[Math.floor(i)] + (sorted[Math.ceil(i)] - sorted[Math.floor(i)]) * (i - Math.floor(i));
};

/** Measured full shots (not putts) from your rounds and 18Birdies, newest first. */
function useClubShots() {
  const rounds = useStore((s) => s.rounds);
  const bag = useStore((s) => s.bag);
  return useMemo(() => clubLog(Object.values(rounds), bag.importedShots ?? [])
    .filter((s) => s.club !== PUTTER && s.yards != null && s.yards > 0 && s.yards <= MAX_SHOT_YD), [rounds, bag.importedShots]);
}

const clubName = (bag: Bag, id: string) => bag.clubs.find((c) => c.id === id)?.name ?? id.toUpperCase();

function distances(shots: ClubLogShot[]) {
  const ys = shots.map((s) => s.yards!).sort((a, b) => a - b);
  return { n: ys.length, median: pct(ys, 0.5), low: pct(ys, 0.25), high: pct(ys, 0.75), max: ys.at(-1)! };
}

/** Every club with shots, in bag order: the typical range (middle half of shots) as a bar, the median as a dot. */
export function ClubsOverview() {
  const shots = useClubShots();
  const bag = useStore((s) => s.bag);
  const rows = useMemo(() => {
    const order = new Map(bag.clubs.map((c, i) => [c.id, i]));
    const ids = [...new Set(shots.map((s) => s.club))].sort((a, b) => (order.get(a) ?? 99) - (order.get(b) ?? 99));
    return ids.map((id) => ({ id, ...distances(shots.filter((s) => s.club === id)) }));
  }, [shots, bag.clubs]);
  if (!rows.length) return <Empty icon={<Target />} title="No club distances yet">Track shots during a round, or import your 18Birdies history from You → My bag.</Empty>;
  const scale = Math.max(...rows.map((r) => r.high)) * 1.08;
  const x = (v: number) => `${(100 * v) / scale}%`;
  return (
    <section className="rounded-2xl border bg-card">
      <div className="flex items-baseline justify-between gap-3 px-4 pt-4 pb-1">
        <h3 className="font-semibold">Club distances</h3>
        <p className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className="flex items-center gap-1"><span className="h-2 w-4 rounded-full bg-primary/25" />Typical</span>
          <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-primary" />Median</span>
        </p>
      </div>
      <ul className="divide-y">
        {rows.map((r) => (
          <li key={r.id}>
            <a href={`#golf/club/${encodeURIComponent(r.id)}`} className="flex min-h-14 items-center gap-3 px-4 py-2 active:bg-accent"
              aria-label={`${clubName(bag, r.id)}: median ${yd(r.median)} yards, typical ${yd(r.low)} to ${yd(r.high)}, ${r.n} shots`}>
              <span className="w-16 shrink-0">
                <span className="block truncate text-sm font-semibold">{clubName(bag, r.id)}</span>
                <span className="block text-xs text-muted-foreground tabular-nums">{r.n} {r.n === 1 ? 'shot' : 'shots'}</span>
              </span>
              <span className="relative h-6 flex-1" aria-hidden>
                <span className="absolute inset-x-0 top-1/2 h-px bg-border" />
                <span className="absolute top-1/2 h-3 min-w-3 -translate-y-1/2 rounded-full bg-primary/25" style={{ left: x(r.low), width: x(r.high - r.low) }} />
                <span className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary ring-2 ring-card" style={{ left: x(r.median) }} />
              </span>
              <span className="w-12 shrink-0 text-right text-lg font-bold tabular-nums">{yd(r.median)}</span>
            </a>
          </li>
        ))}
      </ul>
      <p className="px-4 pt-1 pb-3 text-xs text-muted-foreground">Yards, where the ball finished. Tap a club for every shot.</p>
    </section>
  );
}

/** One club: the numbers, where it finishes, distance over time, and the shot log. */
export function ClubPage({ club }: { club: string }) {
  const all = useClubShots();
  const bag = useStore((s) => s.bag);
  const theme = useResolvedTheme();
  const [mapShot, setMapShot] = useState<ClubLogShot | null>(null);
  const shots = useMemo(() => all.filter((s) => s.club === club), [all, club]);
  const name = clubName(bag, club);
  const stock = bag.clubs.find((c) => c.id === club)?.stock;
  const header = <PageHeader back={() => go('golf/clubs')} title={name} sub={stock ? `Your bag says ${stock} y` : undefined} />;
  if (!shots.length) return <>{header}<Empty icon={<Target />} title={`No ${name} shots yet`} /></>;

  const d = distances(shots);
  return (
    <div className="pb-8">
      {header}
      <div className="space-y-4 px-4 pt-2">
        <dl className="grid grid-cols-4 gap-2 text-center">
          {[['Median', yd(d.median)], ['Typical', `${yd(d.low)}–${yd(d.high)}`], ['Longest', yd(d.max)], ['Shots', String(d.n)]].map(([label, value]) => (
            <div key={label} className="rounded-2xl border bg-card px-1 py-3">
              <dd className="text-lg font-bold tabular-nums">{value}</dd>
              <dt className="text-xs text-muted-foreground">{label}</dt>
            </div>
          ))}
        </dl>
        <Dispersion shots={shots} onMap={setMapShot} />
        <Progression key={theme} shots={shots} />
        <ShotLog shots={shots} onMap={setMapShot} />
      </div>
      <Drawer open={mapShot !== null} onOpenChange={open => { if (!open) setMapShot(null); }}>
        <DrawerContent>
          {mapShot?.start && mapShot.end && <>
            <DrawerHeader>
              <DrawerTitle>{name} · {yd(mapShot.yards)} y</DrawerTitle>
              <DrawerDescription>{mapShot.course} · Hole {mapShot.hole} · {date(mapShot.time)}</DrawerDescription>
            </DrawerHeader>
            <div className="relative mx-4 mb-5 h-[260px] overflow-hidden rounded-xl bg-muted">
              <MapBoundary><Suspense fallback={<p className="p-4 text-sm">Loading map…</p>}>
                <ShotMap key={mapShot.id} start={mapShot.start} end={mapShot.end} />
              </Suspense></MapBoundary>
            </div>
          </>}
        </DrawerContent>
      </Drawer>
    </div>
  );
}

/** Where each shot finished, relative to a line from the ball to the green. */
function Dispersion({ shots, onMap }: { shots: ClubLogShot[]; onMap: (s: ClubLogShot) => void }) {
  const points = shots.flatMap((shot) => { const xy = dispersionPoint(shot); return xy ? [{ shot, xy }] : []; });
  if (!points.length) return null;
  const left = points.filter(({ xy }) => xy[0] < -10).length;
  const right = points.filter(({ xy }) => xy[0] > 10).length;
  const scale = Math.max(25, ...points.flatMap(({ xy: [x, y] }) => [Math.abs(x) * 1.4, Math.abs(y)])) * 1.1;
  const baseline = points.some(({ xy }) => xy[1] < 0) ? 120 : 212;
  const px = Math.min(1, (baseline - 20) / scale, 130 / Math.max(1, ...points.map(({ xy }) => Math.abs(xy[0]))));
  const share = (n: number) => `${Math.round((100 * n) / points.length)}%`;
  return (
    <section className="rounded-2xl border bg-card p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="font-semibold">Dispersion</h3>
        <p className="text-xs text-muted-foreground tabular-nums">{share(left)} left · {share(points.length - left - right)} straight · {share(right)} right</p>
      </div>
      <svg viewBox="0 0 320 245" className="mx-auto mt-3 w-full max-w-md rounded-xl bg-muted" aria-label="Where shots finished, relative to the line toward the green">
        <path d={`M160 15V225 M20 ${baseline}H300`} className="stroke-muted-foreground/50" strokeDasharray="4 4" />
        <text x="10" y="237" className="fill-muted-foreground text-[10px]">Left</text>
        <text x="160" y="12" textAnchor="middle" className="fill-muted-foreground text-[10px]">Toward the green</text>
        <text x="310" y="237" textAnchor="end" className="fill-muted-foreground text-[10px]">Right</text>
        {points.map(({ shot, xy: [x, y] }) => <circle key={shot.id} cx={160 + x * px} cy={baseline - y * px}
          r="6" role="button" tabIndex={0} aria-label={`${shot.course}, hole ${shot.hole}, ${yd(shot.yards)} yards, ${Math.round(Math.abs(x))} yards ${x < 0 ? 'left' : 'right'}`}
          className="cursor-pointer fill-primary/75 stroke-background focus:stroke-foreground" onClick={() => onMap(shot)}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onMap(shot); } }} />)}
      </svg>
      <p className="mt-2 text-xs text-muted-foreground">{points.length} shots with a known green. Tap a dot to see it on the map.</p>
    </section>
  );
}

function Progression({ shots }: { shots: ClubLogShot[] }) {
  const ys = useMemo(() => [...shots].reverse().map((s) => s.yards!), [shots]);
  const data = useMemo<uPlot.AlignedData>(() => [ys.map((_, i) => i + 1), ys, rollingMedian(ys)], [ys]);
  const series = useMemo<uPlot.Series[]>(() => {
    const css = getComputedStyle(document.documentElement);
    const green = css.getPropertyValue('--primary').trim() || '#21916a';
    const orange = css.getPropertyValue('--chart-trend').trim() || '#e48739';
    return [
      { label: 'Shot', stroke: green, width: 0, paths: () => null, points: { show: true, size: 6, fill: green } },
      { label: 'Median of last 10', stroke: orange, width: 2.5, points: { show: false } },
    ];
  }, []);
  if (ys.length < 3) return null;
  return (
    <section className="rounded-2xl border bg-card p-4">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h3 className="font-semibold">Distance over time</h3>
        <p className="flex gap-3 text-xs text-muted-foreground">
          <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-primary" />Shot</span>
          <span className="flex items-center gap-1"><span className="h-0.5 w-3 rounded bg-chart-trend" />Last 10</span>
        </p>
      </div>
      <Chart data={data} series={series} height={170} yLabel="yards" time={false} />
    </section>
  );
}

function ShotLog({ shots, onMap }: { shots: ClubLogShot[]; onMap: (s: ClubLogShot) => void }) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const q = query.trim().toLowerCase();
  const found = q ? shots.filter((s) => `${s.course} hole ${s.hole} ${date(s.time)} ${s.source}`.toLowerCase().includes(q)) : shots;
  return (
    <details className="group rounded-2xl border bg-card">
      <summary className="flex min-h-12 cursor-pointer items-center justify-between px-4 font-semibold">
        Shot log <span className="text-sm font-normal text-muted-foreground">{shots.length} shots</span>
      </summary>
      <div className="px-4 pb-3">
        <label className="relative block">
          <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => { setQuery(e.target.value); setLimit(PAGE); }} placeholder="Course, hole or date" aria-label="Search shots" className="h-11 rounded-xl pl-9 text-base" />
        </label>
        <ul className="mt-2 divide-y">
          {found.slice(0, limit).map((s) => (
            <li key={s.id}>
              <button type="button" disabled={!s.start || !s.end} onClick={() => onMap(s)} className="flex min-h-12 w-full items-center justify-between gap-3 py-2 text-left">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{s.course.replace(/ Golf Course$/, '')} · Hole {s.hole}</span>
                  <span className="block text-xs text-muted-foreground">{date(s.time)}{s.source === '18Birdies' && ' · 18Birdies'}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2 text-sm font-semibold tabular-nums">{yd(s.yards)} y{s.start && s.end && <MapPin className="size-4 text-primary" />}</span>
              </button>
            </li>
          ))}
        </ul>
        {!found.length && <p className="py-3 text-sm text-muted-foreground">No shots match.</p>}
        {limit < found.length && <Button variant="outline" className="mt-2 w-full rounded-xl" onClick={() => setLimit(limit + PAGE)}>Show more</Button>}
      </div>
    </details>
  );
}
