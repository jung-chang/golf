// Trends: your headline numbers, then Scoring (score, putting, greens over time; how holes go against par)
// or Clubs (how far each club goes). Rounds tracked here and imported from 18Birdies both count.
import { useMemo } from 'react';
import type uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { ChartLine } from 'lucide-react';
import { Empty, PageHeader } from '@/components/page';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { playedRounds, rollingMean, scoreMix, type PlayedRound } from '@/lib/history';
import { handicapIndex } from '@/lib/stats';
import { useStore } from '@/lib/store';
import { useResolvedTheme } from '@/lib/theme';
import { cn } from '@/lib/utils';
import { Chart } from './Chart';
import { ClubsOverview } from './Clubs';

const RECENT = 10;
const color = (v: string) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;

export default function Trends({ view }: { view: 'scoring' | 'clubs' }) {
  const rounds = useStore((s) => s.rounds);
  const imported = useStore((s) => s.bag.importedRounds);
  const played = useMemo(() => playedRounds(rounds, imported).filter((r) => r.done && r.holes > 0), [rounds, imported]);

  // Headline numbers, from your most recent rounds (newest first).
  const full = played.filter((r) => r.holes === 18);
  const withPutts = played.filter((r) => r.puttHoles > 0).slice(0, RECENT);
  const puttHoles = withPutts.reduce((n, r) => n + r.puttHoles, 0);
  const hi = handicapIndex(played.flatMap((r) => (r.differential == null ? [] : [r.differential])).reverse());
  const stats: [string, string][] = [
    ['Handicap', hi != null ? hi.toFixed(1) : '–'],
    ['Avg score', full.length ? mean(full.slice(0, RECENT).map((r) => r.score)).toFixed(1) : '–'],
    ['Putts/hole', puttHoles ? (withPutts.reduce((n, r) => n + r.putts!, 0) / puttHoles).toFixed(2) : '–'],
    ['Greens', puttHoles ? `${Math.round((100 * withPutts.reduce((n, r) => n + r.gir!, 0)) / puttHoles)}%` : '–'],
  ];

  return (
    <div className="pb-8">
      <PageHeader title="Trends" />
      <div className="space-y-4 px-4 pt-2">
        <div>
          <div className="grid grid-cols-4 gap-2 text-center">
            {stats.map(([label, value]) => (
              <div key={label} className="rounded-2xl border bg-card px-1 py-3">
                <p className="text-xl font-bold tabular-nums">{value}</p>
                <p className="text-xs text-muted-foreground">{label}</p>
              </div>
            ))}
          </div>
          <p className="mt-1.5 px-1 text-xs text-muted-foreground">
            {hi == null ? 'Handicap after 3 tracked 18-hole rounds. ' : ''}Averages from your last {RECENT} rounds.
          </p>
        </div>

        <Tabs value={view} onValueChange={(v) => location.replace(`#golf/${v === 'clubs' ? 'clubs' : 'trends'}`)}>
          <TabsList className="h-10 w-full rounded-full">
            <TabsTrigger value="scoring" className="rounded-full">Scoring</TabsTrigger>
            <TabsTrigger value="clubs" className="rounded-full">Clubs</TabsTrigger>
          </TabsList>
        </Tabs>

        {view === 'clubs' ? <ClubsOverview /> : played.length ? <Scoring played={played} /> : (
          <Empty icon={<ChartLine />} title="No trends yet">Play a round, or import your 18Birdies history from You → My bag.</Empty>
        )}
      </div>
    </div>
  );
}

function Scoring({ played }: { played: PlayedRound[] }) {
  const theme = useResolvedTheme();
  const [green, orange] = useMemo(() => [color('--primary'), color('--chart-trend')], [theme]);
  const old = useMemo(() => [...played].reverse(), [played]); // oldest first for charts
  const full = old.filter((r) => r.holes === 18);
  const putting = old.filter((r) => r.puttHoles > 0);
  const { mix, holes, byPar } = useMemo(() => scoreMix(played), [played]);
  const best = full.length ? Math.min(...full.map((r) => r.score)) : null;

  return (
    <div className="space-y-3">
      <TrendCard title="Score" note={best != null ? `18 holes · best ${best}` : undefined} rounds={full} value={(r) => r.score} green={green} orange={orange}
        empty="Your 18-hole scores chart here after two full rounds." />
      <TrendCard title="Putts per hole" rounds={putting} value={(r) => r.putts! / r.puttHoles} digits={2} green={green} orange={orange}
        empty="Log putts in a round and your putting trend shows here." />
      <TrendCard title="Greens in regulation" rounds={putting} value={(r) => (100 * r.gir!) / r.puttHoles} unit="%" yRange={[0, 100]} green={green} orange={orange}
        empty="Greens are counted on holes where you logged putts." />
      {holes > 0 && <ScoreMix mix={mix} holes={holes} byPar={byPar} />}
    </div>
  );
}

/** A per-round number over time: each round as a dot, the 5-round average as a line, and the latest average. */
function TrendCard({ title, note, rounds, value, unit = '', digits = 0, yRange, empty, green, orange }: {
  title: string; note?: string; rounds: PlayedRound[]; value: (r: PlayedRound) => number; unit?: string; digits?: number; yRange?: [number, number]; empty: string; green: string; orange: string;
}) {
  const data = useMemo<uPlot.AlignedData>(() => {
    const ys = rounds.map(value);
    // uPlot needs strictly increasing x; nudge rounds on the same day.
    return [rounds.map((r, i) => r.t / 1000 + i * 1e-3), ys, rollingMean(ys)];
  }, [rounds, value]);
  const series = useMemo<uPlot.Series[]>(() => [
    { label: 'Round', stroke: green, width: 0, paths: () => null, points: { show: true, size: 7, fill: green } },
    { label: '5-round average', stroke: orange, width: 2.5, points: { show: false } },
  ], [green, orange]);
  const latest = (data[2] as number[]).at(-1);
  return (
    <section className="space-y-2 rounded-2xl border bg-card p-4">
      <div className="flex items-baseline justify-between gap-3">
        <div>
          <h3 className="font-semibold">{title}</h3>
          {note && <p className="text-xs text-muted-foreground">{note}</p>}
        </div>
        {latest != null && <p className="text-right"><span className="text-xl font-bold tabular-nums">{latest.toFixed(digits)}{unit}</span><span className="block text-xs text-muted-foreground">last 5 avg</span></p>}
      </div>
      {rounds.length > 1 ? (
        <>
          <Chart data={data} series={series} height={160} yRange={yRange} />
          <p className="flex gap-3 text-xs text-muted-foreground">
            <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-primary" />Each round</span>
            <span className="flex items-center gap-1"><span className="h-0.5 w-3 rounded bg-chart-trend" />5-round average</span>
          </p>
        </>
      ) : <p className="text-sm text-muted-foreground">{empty}</p>}
    </section>
  );
}

const MIX = [
  ['birdie', 'Birdie+', 'bg-primary'],
  ['par', 'Par', 'bg-primary/45'],
  ['bogey', 'Bogey', 'bg-secondary'],
  ['double', 'Double+', 'bg-orange'],
] as const;

/** Of every hole played, how many were birdies, pars, bogeys…; and the average score on par 3s, 4s and 5s. */
function ScoreMix({ mix, holes, byPar }: ReturnType<typeof scoreMix>) {
  const share = (n: number) => Math.round((100 * n) / holes);
  return (
    <section className="space-y-3 rounded-2xl border bg-card p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="font-semibold">Scoring by hole</h3>
        <p className="text-xs text-muted-foreground tabular-nums">{holes} holes</p>
      </div>
      <div className="flex h-3 overflow-hidden rounded-full" aria-hidden>
        {MIX.map(([k, , bg]) => mix[k] > 0 && <span key={k} className={bg} style={{ width: `${(100 * mix[k]) / holes}%` }} />)}
      </div>
      <ul className="grid grid-cols-4 gap-1 text-center">
        {MIX.map(([k, label, bg]) => (
          <li key={k}>
            <p className="text-base font-bold tabular-nums">{share(mix[k])}%</p>
            <p className="flex items-center justify-center gap-1 text-xs text-muted-foreground"><span className={cn('size-2 rounded-full', bg)} />{label}</p>
          </li>
        ))}
      </ul>
      <div className="grid grid-cols-3 gap-2 border-t pt-3 text-center">
        {([3, 4, 5] as const).map((p) => (
          <div key={p}>
            <p className="text-base font-bold tabular-nums">{byPar[p] != null ? byPar[p]!.toFixed(2) : '–'}</p>
            <p className="text-xs text-muted-foreground">Par {p} avg</p>
          </div>
        ))}
      </div>
    </section>
  );
}
