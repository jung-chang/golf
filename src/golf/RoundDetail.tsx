// One round: how it went, the scorecard, then each hole's shots in order (club and distance).
// Tracked rounds can be edited hole by hole; 18Birdies imports are read-only.
import { Children, lazy, Suspense, useMemo, useState } from 'react';
import { ChevronRight, Flag, Pencil, Trash2, Users } from 'lucide-react';
import { Empty, Group, PageHeader, Row } from '@/components/page';
import { Button } from '@/components/ui/button';
import { shortName, shotLocationLabel, shotYards } from '@/lib/clubs';
import { fromImported, fromTracked, type HoleResult, type PlayedRound } from '@/lib/history';
import { go } from '@/lib/nav';
import { emptyHole, finished, fmtToPar, holeScore } from '@/lib/round';
import { deleteRound, getState, saveRound, setActive, useStore } from '@/lib/store';
import { commitHoleEdit, shotId } from '@/lib/tracking';
import { cn } from '@/lib/utils';
import type { Bag, ImportedClubShot, Round } from '@/schemas/round';
import { getCourse } from '@/lib/courses';
import { courseLabel } from '@/features/games/RoundRow';

const HoleEditor = lazy(() => import('../play/HoleEditor').then(m => ({ default: m.HoleEditor })));
const back = () => go('games/past');

/** Score mark: birdie or better circled in green, bogey boxed in sand, double or worse in tangerine. */
function scoreClass(score: number, par: number | null) {
  if (!score || par == null) return '';
  const d = score - par;
  return d < 0 ? 'bg-primary text-primary-foreground rounded-full' : d === 1 ? 'bg-secondary rounded-md' : d > 1 ? 'bg-orange-soft text-orange-strong rounded-md' : '';
}

type CardHole = HoleResult & { putts?: number; open?: boolean }; // open: strokes recorded, never finished

function Nine({ holes, label, onPick }: { holes: CardHole[]; label: string; onPick?: (hole: number) => void }) {
  const total = (f: (h: CardHole) => number | null | undefined) => holes.reduce((s, h) => s + (f(h) ?? 0), 0);
  const mark = (h: CardHole) => <span className={cn('mx-auto grid size-6 place-content-center', h.open ? 'rounded-md bg-orange-soft text-orange-strong' : scoreClass(h.score, h.par))}>{h.open ? '?' : h.score || (onPick ? '·' : '')}</span>;
  const cell = 'w-7 py-1.5 text-center';
  const hasPar = holes.some((h) => h.par != null);
  const hasPutts = holes.some((h) => h.putts);
  return (
    <table className="w-full text-sm tabular-nums">
      <tbody>
        <tr className="text-xs text-muted-foreground">
          <th className="py-1.5 pr-2 text-left font-medium">Hole</th>{holes.map((h) => <th key={h.hole} className={cn(cell, 'font-medium')}>{h.hole}</th>)}<th className="pl-1 text-right font-semibold">{label}</th>
        </tr>
        {hasPar && <tr className="text-muted-foreground">
          <td className="pr-2">Par</td>{holes.map((h) => <td key={h.hole} className={cell}>{h.par ?? ''}</td>)}<td className="pl-1 text-right">{total((h) => h.par)}</td>
        </tr>}
        <tr className="font-semibold">
          <td className="pr-2">Score</td>
          {holes.map((h) => <td key={h.hole} className={onPick ? 'w-7 text-center' : cell}>{onPick
            ? <button type="button" aria-label={`Hole ${h.hole}, ${h.open ? 'not finished' : h.score || 'no score'}`} onClick={() => onPick(h.hole)} className="grid min-h-11 w-full place-items-center">{mark(h)}</button> : mark(h)}</td>)}
          <td className="pl-1 text-right">{total((h) => (h.open ? 0 : h.score)) || ''}</td>
        </tr>
        {hasPutts && <tr className="text-muted-foreground">
          <td className="pr-2">Putts</td>{holes.map((h) => <td key={h.hole} className={cell}>{h.putts || ''}</td>)}<td className="pl-1 text-right">{total((h) => h.putts) || ''}</td>
        </tr>}
      </tbody>
    </table>
  );
}

function Scorecard({ holes, onPick }: { holes: CardHole[]; onPick?: (hole: number) => void }) {
  if (!holes.length) return null;
  return (
    <section className="space-y-3 overflow-x-auto rounded-2xl border bg-card p-3">
      <Nine holes={holes.slice(0, 9)} label={holes.length > 9 ? 'Out' : 'Tot'} onPick={onPick} />
      {holes.length > 9 && <Nine holes={holes.slice(9)} label="In" onPick={onPick} />}
    </section>
  );
}

function Summary({ r }: { r: PlayedRound }) {
  const tiles: [string, string][] = [
    ['Score', r.score ? String(r.score) : '–'],
    ['To par', r.holes ? fmtToPar(r.toPar) : '–'],
    ['Putts', r.putts != null ? String(r.putts) : '–'],
    ['Greens', r.gir != null ? `${r.gir}/${r.puttHoles}` : '–'],
  ];
  return (
    <div className="grid grid-cols-4 gap-2 text-center">
      {tiles.map(([label, value]) => (
        <div key={label} className="rounded-2xl border bg-card py-3">
          <p className="text-xl font-bold tabular-nums">{value}</p>
          <p className="text-xs text-muted-foreground">{label}</p>
        </div>
      ))}
    </div>
  );
}

/** One hole: number, par and score, then each shot as a step (club · distance), putts and penalties. */
function HoleCard({ hole, par, score, open, onEdit, children }: { hole: number; par: number | null; score: number; open?: boolean; onEdit?: () => void; children: React.ReactNode }) {
  const head = (
    <>
      <span className="text-left font-semibold whitespace-nowrap">Hole {hole}</span>
      <span className="flex-1 pl-1 text-left text-sm text-muted-foreground">{par != null && `Par ${par}`}</span>
      {open ? <span className="text-xs font-medium text-orange-strong">Not finished</span> : score > 0 && <span className={cn('grid size-7 place-content-center text-sm font-bold tabular-nums', scoreClass(score, par))}>{score}</span>}
      {onEdit && <Pencil className="size-4 text-muted-foreground" />}
    </>
  );
  return (
    <li className="space-y-2 px-4 py-3">
      {onEdit
        ? <button type="button" aria-label={`Edit hole ${hole} · map & shots`} onClick={onEdit} className="flex min-h-9 w-full items-center gap-2 rounded-lg">{head}</button>
        : <div className="flex min-h-9 items-center gap-2">{head}</div>}
      {Children.toArray(children).length > 0 && <div className="flex flex-wrap items-center gap-1.5">{children}</div>}
    </li>
  );
}

const step = 'inline-flex min-h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium';
const Extra = ({ n, one, many, warn }: { n: number; one: string; many: string; warn?: boolean }) =>
  n > 0 ? <span className={cn(step, warn ? 'bg-orange-soft text-orange-strong' : 'bg-accent text-accent-foreground')}>{n} {n === 1 ? one : many}</span> : null;

function trackedHoles(r: Round, bag: Bag, editable: (n: number) => boolean, edit: (hole: number, shot?: string) => void) {
  const name = (club: string) => shortName(bag.clubs.find((c) => c.id === club)?.name ?? club);
  return Object.keys(r.pars).map(Number).sort((a, b) => a - b).filter((n) => holeScore(r.holes[n]) > 0).map((n) => {
    const h = r.holes[n];
    const canEdit = editable(n);
    return (
      <HoleCard key={n} hole={n} par={r.pars[n] ?? null} score={holeScore(h)} open={!finished(h)} onEdit={canEdit ? () => edit(n) : undefined}>
        {h.shots.map((s, i) => {
          const id = shotId(s, i, n);
          const yards = shotYards(s);
          const label = <><span className={s.mishit ? 'line-through' : undefined}>{name(s.club)}</span><span className="tabular-nums opacity-75">{yards != null ? `${Math.round(yards)} y` : 'no GPS'}</span></>;
          const cls = cn(step, yards != null ? 'bg-secondary text-secondary-foreground' : 'bg-orange-soft text-orange-strong');
          return canEdit
            ? <button key={id} type="button" className={cn(cls, 'hover:brightness-95')} aria-label={`Edit hole ${n}, shot ${i + 1}, ${bag.clubs.find((c) => c.id === s.club)?.name ?? s.club}, ${shotLocationLabel(s)}`} onClick={() => edit(n, id)}>{label}</button>
            : <span key={id} className={cls}>{label}</span>;
        })}
        <Extra n={h.putts} one="putt" many="putts" />
        <Extra n={h.penalties} one="penalty" many="penalties" warn />
      </HoleCard>
    );
  });
}

function importedHoles(r: PlayedRound, shots: ImportedClubShot[], bag: Bag) {
  const name = (club: string) => shortName(bag.clubs.find((c) => c.id === club)?.name ?? club.toUpperCase());
  const byHole = new Map<number, ImportedClubShot[]>();
  for (const s of shots.filter((x) => x.id.startsWith(`18birdies:${r.id}:`)).sort((a, b) => a.time - b.time)) byHole.set(s.hole, [...(byHole.get(s.hole) ?? []), s]);
  if (!byHole.size) return []; // the scorecard already says it all
  const holes = r.results.length ? r.results : [...byHole.keys()].sort((a, b) => a - b).map((hole) => ({ hole, par: null, score: 0 }));
  return holes.map((h) => (
    <HoleCard key={h.hole} hole={h.hole} par={h.par} score={h.score}>
      {(byHole.get(h.hole) ?? []).map((s) => (
        <span key={s.id} className={cn(step, 'bg-secondary text-secondary-foreground')}>{name(s.club)}<span className="tabular-nums opacity-75">{Math.round(s.yards)} y</span></span>
      ))}
    </HoleCard>
  ));
}

export function RoundDetail({ id }: { id: string }) {
  const rounds = useStore((s) => s.rounds);
  const bag = useStore((s) => s.bag);
  const r = rounds[id];
  const played = useMemo(() => {
    if (r) return fromTracked(r);
    const imported = bag.importedRounds?.find((x) => x.id === id);
    return imported && fromImported(imported);
  }, [r, id, bag.importedRounds]);
  const [confirming, setConfirming] = useState(false);
  const [editor, setEditor] = useState<{ hole: number; shot?: string } | null>(null);
  if (!played) return <><PageHeader back={back} title="Round" /><Empty icon={<Flag />} title="Round not found" /></>;

  const course = r ? getCourse(r.courseId) : undefined;
  const editing = course?.holes.find(h => h.number === editor?.hole);
  const date = new Date(played.t).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  const card: CardHole[] = r
    ? Object.keys(r.pars).map(Number).sort((a, b) => a - b).map((n) => ({ hole: n, par: r.pars[n] ?? null, score: holeScore(r.holes[n]), putts: r.holes[n]?.putts, open: holeScore(r.holes[n]) > 0 && !finished(r.holes[n]) }))
    : played.results;
  const holes = r
    ? trackedHoles(r, bag, (n) => !!course?.holes.some((h) => h.number === n), (hole, shot) => setEditor({ hole, shot }))
    : importedHoles(played, bag.importedShots ?? [], bag);

  return (
    <div className="pb-8">
      <PageHeader back={back} title={courseLabel(played.course)} sub={[date, played.tees, played.source === '18Birdies' && 'from 18Birdies'].filter(Boolean).join(' · ')} />
      <div className="space-y-5 px-4 pt-2">
        <Summary r={played} />
        <Scorecard holes={card} onPick={r && course ? (hole) => setEditor({ hole }) : undefined} />

        {r?.gameId && (
          <Group><Row icon={<Users />} label="Group game" sub="Leaderboard and who played" href={`#games/${r.gameId}`} value={<ChevronRight className="size-4" />} /></Group>
        )}

        {holes.length > 0 && (
          <section className="space-y-2">
            <h2 className="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Hole by hole</h2>
            <ul className="divide-y rounded-2xl border bg-card">{holes}</ul>
          </section>
        )}

        {r && (
          <div className="flex gap-2">
            {!r.done && <Button className="h-12 flex-1 rounded-2xl text-base" onClick={() => { setActive(r.id); go('golf/play'); }}><Flag /> Continue round</Button>}
            <Button
              variant={confirming ? 'destructive' : 'ghost'}
              className={cn('h-12 rounded-2xl', !confirming && 'text-flag', r.done && 'flex-1')}
              onClick={() => { if (!confirming) return setConfirming(true); deleteRound(r.id); back(); }}
              onBlur={() => setConfirming(false)}
            >
              <Trash2 /> {confirming ? 'Tap again to delete' : 'Delete round'}
            </Button>
          </div>
        )}
      </div>
      {r && editing && <Suspense fallback={<p role="status">Loading hole editor…</p>}><HoleEditor key={editing.number} hole={editing}
        state={r.holes[editing.number] ?? emptyHole()} bag={bag} teeId={r.teeId} activeHole={r.done ? undefined : r.current} initialShot={editor?.shot} onClose={() => setEditor(null)}
        onSave={(expected, draft) => { const latest = getState().rounds[id]; if (!latest) throw new Error('This round is no longer available.'); saveRound(commitHoleEdit(latest, editing.number, expected, latest.done ? { ...draft, completed: holeScore(draft) > 0 } : draft)); setEditor(null); }} /></Suspense>}
    </div>
  );
}
