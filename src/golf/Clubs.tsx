import { lazy, Suspense, useMemo, useState } from 'react';
import { MapPin, Upload } from 'lucide-react';
import { toast } from 'sonner';
import 'uplot/dist/uPlot.min.css';
import { Button } from '@/components/ui/button';
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from '@/components/ui/drawer';
import { clubLog, dispersionPoint, readBirdiesShots, type ClubLogShot } from '@/lib/club-log';
import { rollingMedian } from '@/lib/stats';
import { getState, saveBag, useStore } from '@/lib/store';
import { Chart } from './Chart';
import { MapBoundary } from '@/play/MapBoundary';

const ShotMap = lazy(() => import('./ClubShotMap'));
const date = (time: number) => new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const distance = (yards: number | null) => yards == null ? '—' : `${Math.round(yards)} yd`;
const PAGE = 20;
const series = [
  { label: 'Each shot', stroke: '#21916a', width: 0, paths: () => null, points: { show: true, size: 7, fill: '#21916a' } },
  { label: 'Rolling median', stroke: '#e48739', width: 2, points: { show: false } },
];

export default function Clubs() {
  const rounds = useStore(s => s.rounds);
  const bag = useStore(s => s.bag);
  const log = useMemo(() => clubLog(Object.values(rounds), bag.importedShots ?? []), [rounds, bag.importedShots]);
  const clubs = [...new Set([...bag.clubs.map(c => c.id), ...log.map(s => s.club)])];
  const [selection, setSelection] = useState('');
  const [mapShot, setMapShot] = useState<ClubLogShot | null>(null);
  const club = selection || log[0]?.club || clubs[0];
  const name = (id: string) => bag.clubs.find(c => c.id === id)?.name ?? id.toUpperCase();

  async function importArchive(file: File) {
    try {
      const owner = getState().owner;
      const { shots, rounds } = readBirdiesShots(JSON.parse(await file.text()));
      const current = getState();
      if (!owner || current.owner !== owner || !current.loaded) return;
      const merged = new Map((current.bag.importedShots ?? []).map(s => [s.id, s]));
      const cards = new Map((current.bag.importedRounds ?? []).map(r => [r.id, r]));
      const before = merged.size;
      const cardsBefore = cards.size;
      for (const shot of shots) merged.set(shot.id, shot);
      for (const round of rounds) cards.set(round.id, round);
      if (merged.size > 5000 || cards.size > 1000) throw new Error('This archive exceeds the import limit.');
      if (!shots.length && !rounds.length) throw new Error('No usable rounds or shots were found in this archive.');
      saveBag({ ...current.bag, importedShots: [...merged.values()], importedRounds: [...cards.values()] });
      toast.success(`Added ${merged.size - before} tracked shots and ${cards.size - cardsBefore} scorecards`);
    } catch (error) {
      toast.error(error instanceof SyntaxError ? 'Choose an 18Birdies JSON export.' : error instanceof Error ? error.message : 'Import failed.');
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-sm font-medium">Club
          <select value={club} onChange={e => setSelection(e.target.value)} className="min-h-11 rounded-xl border bg-card px-3 text-base">
            {clubs.map(id => <option key={id} value={id}>{name(id)} ({log.filter(s => s.club === id).length})</option>)}
          </select>
        </label>
        <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border bg-card px-3 text-sm font-medium focus-within:ring-2 focus-within:ring-ring">
          <Upload className="size-4" /> Import 18Birdies
          <input className="sr-only" type="file" accept=".json,application/json" onChange={e => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (file) void importArchive(file);
          }} />
        </label>
      </div>
      <ClubDetail key={club} shots={log.filter(s => s.club === club)} onMap={setMapShot} />
      <Drawer open={mapShot !== null} onOpenChange={open => { if (!open) setMapShot(null); }}>
        <DrawerContent>
          {mapShot?.start && mapShot.end && <>
            <DrawerHeader>
              <DrawerTitle>{name(mapShot.club)} · {distance(mapShot.yards)}</DrawerTitle>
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

function ClubDetail({ shots, onMap }: { shots: ClubLogShot[]; onMap: (shot: ClubLogShot) => void }) {
  const [limit, setLimit] = useState(PAGE);
  const measured = shots.flatMap(s => s.yards == null ? [] : [s.yards]).reverse();
  const total = measured.reduce((sum, yards) => sum + yards, 0);
  const progression: [number[], number[], number[]] = [
    measured.map((_, i) => i + 1), measured, rollingMedian(measured),
  ];
  const recent = measured.slice(-10);
  const previous = measured.slice(-20, -10);
  const spread = (values: number[]) => Math.max(...values) - Math.min(...values);
  const points = shots.flatMap(shot => {
    const xy = dispersionPoint(shot);
    return xy ? [{ shot, xy }] : [];
  });
  const scale = Math.max(25, ...points.flatMap(({ xy: [x, y] }) => [Math.abs(x) * 1.4, Math.abs(y)])) * 1.1;
  const hasBackward = points.some(({ xy }) => xy[1] < 0);
  const baseline = hasBackward ? 120 : 212;
  const pixelsPerYard = Math.min(1, (baseline - 20) / scale, 130 / Math.max(1, ...points.map(({ xy }) => Math.abs(xy[0]))));
  return <>
    <dl className="grid grid-cols-4 gap-2">
      {[
        ['Tracked', shots.length],
        ['Min', distance(measured.length ? Math.min(...measured) : null)],
        ['Avg', distance(measured.length ? total / measured.length : null)],
        ['Max', distance(measured.length ? Math.max(...measured) : null)],
      ].map(([label, value]) => <div key={label} className="rounded-xl border bg-card px-1 py-3 text-center">
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="text-base font-semibold tabular-nums">{value}</dd>
      </div>)}
    </dl>
    <p className="text-xs text-muted-foreground">{measured.length} measured · Total distance where the ball finished</p>
    {shots.length > 0 && <>
      <section className="rounded-2xl border bg-card p-4">
        <h3 className="font-semibold">Dispersion</h3>
        {points.length ? <>
          <p className="mt-1 text-sm text-muted-foreground">{points.length} of {measured.length} measured shots have a mapped green or saved pin. The center line points toward that reference. Tap a dot for the course map.</p>
          <svg viewBox="0 0 320 245" className="mx-auto mt-3 w-full max-w-md rounded-xl bg-muted" aria-label="Shot finish positions relative to the green direction">
            <path d={`M160 15V225 M20 ${baseline}H300`} className="stroke-muted-foreground/50" strokeDasharray="4 4" />
            <text x="10" y="237" className="fill-muted-foreground text-[10px]">Left</text>
            <text x="160" y="237" textAnchor="middle" className="fill-muted-foreground text-[10px]">Shot start</text>
            <text x="310" y="237" textAnchor="end" className="fill-muted-foreground text-[10px]">Right</text>
            {points.map(({ shot, xy: [x, y] }) => <circle key={shot.id} cx={160 + x * pixelsPerYard} cy={baseline - y * pixelsPerYard}
              r="6" role="button" tabIndex={0} aria-label={`${shot.course}, hole ${shot.hole}, ${distance(shot.yards)}, ${Math.round(Math.abs(x))} yards ${x < 0 ? 'left' : 'right'}`}
              className="cursor-pointer fill-primary/75 stroke-background focus:stroke-foreground" onClick={() => onMap(shot)}
              onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onMap(shot); } }}>
              <title>{Math.round(Math.abs(x))} yd {x < 0 ? 'left' : 'right'}</title>
            </circle>)}
          </svg>
        </> : <p className="mt-1 text-sm text-muted-foreground">No green or pin reference for these shots. Open any measured shot below to see its GPS path.</p>}
      </section>
      {measured.length > 1 && <section className="rounded-2xl border bg-card p-4">
        <h3 className="font-semibold">Distance progression</h3>
        <p className="my-2 text-sm text-muted-foreground">Each shot in order, with the rolling median of up to 10 shots. Recent median {distance(progression[2].at(-1) ?? null)}.</p>
        <Chart data={progression} series={series} height={180} yLabel="yards" time={false} />
        {previous.length === 10 && <p className="mt-2 text-sm text-muted-foreground">
          Distance spread over the last 10 shots: {distance(spread(recent))}. Previous 10: {distance(spread(previous))}.
        </p>}
      </section>}
      <section className="rounded-2xl border bg-card p-4">
        <h3 className="mb-2 font-semibold">Shot log</h3>
        <ul className="divide-y">{shots.slice(0, limit).map(s => <li key={s.id}>
          <button type="button" disabled={!s.start || !s.end} onClick={() => onMap(s)} className="flex min-h-12 w-full items-center justify-between gap-3 py-2 text-left">
            <span><span className="block text-sm font-medium">{s.course} · Hole {s.hole}</span>
              <span className="block text-xs text-muted-foreground">{date(s.time)} · {s.source}</span></span>
            <span className="flex shrink-0 items-center gap-2 text-sm font-semibold">{distance(s.yards)}{s.start && s.end && <MapPin className="size-4 text-primary" />}</span>
          </button>
        </li>)}</ul>
        {limit < shots.length && <Button variant="outline" className="mt-2 w-full" onClick={() => setLimit(limit + PAGE)}>Show more shots</Button>}
      </section>
    </>}
    {!shots.length && <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">No shots logged with this club yet.</p>}
  </>;
}
