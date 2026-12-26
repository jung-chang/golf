import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Crosshair, Minus, Plus, Trash2 } from 'lucide-react';
import type { Bag, HoleState, Shot } from '../schemas/round';
import type { Hole } from '../schemas/course';
import { count, holeScore } from '../lib/round';
import { appendShot, deleteEditedShot, draftMapShot, prepareHole, setPenaltyCount, setPuttCount, shotId, splitEditedShot, viewTee, type ShotFix } from '../lib/tracking';
import type { LngLat } from '../lib/geo';
import { shortName, shotLocationLabel, shotYards } from '../lib/clubs';
import { cn } from '../lib/utils';
import { HoleMap } from './HoleMap';
import { ClubPicker } from './ClubPicker';
import { MapBoundary } from './MapBoundary';

const firstPoint = (shot?: Shot) => shot?.pos && !shot.end ? 'end' : 'pos';

export function HoleEditor({ hole, state, bag, teeId, activeHole, here = null, initialShot, initialDraft, initialSplit = false, missed, onClose, onSave, onFinish, onCancelTracking }: {
  hole: Hole; state: HoleState; bag: Bag; teeId: string; activeHole?: number; initialShot?: string;
  here?: ShotFix | null;
  initialDraft?: HoleState; initialSplit?: boolean; missed?: { shot: Shot; text: string; split: boolean }; onClose: () => void; onSave: (expected: HoleState, draft: HoleState) => void;
  onFinish?: (expected: HoleState, draft: HoleState) => void; onCancelTracking?: () => void;
}) {
  const expected = useRef(structuredClone(state));
  const [draft, setDraft] = useState(() => prepareHole(initialDraft ?? state, hole.number));
  const [selected, setSelected] = useState<string | null>(initialShot ?? null);
  const [point, setPoint] = useState<'pos' | 'end'>(() => {
    const shot = draft.shots.find(s => s.id === initialShot);
    return initialDraft && shot?.pos ? 'end' : firstPoint(shot);
  });
  const [clubs, setClubs] = useState(false), [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
  const [error, setError] = useState(''), [recenter, setRecenter] = useState(0);
  const [replaceAdjustment, setReplaceAdjustment] = useState(false);
  const [splitting, setSplitting] = useState(initialSplit);
  const [stops, setStops] = useState<{ draft: HoleState; selected: string }[]>([]);
  const panel = useRef<HTMLDivElement>(null), [panelHeight, setPanelHeight] = useState(80);
  useEffect(() => {
    if (!panel.current || typeof ResizeObserver === 'undefined') return;
    const card = panel.current, editor = card.parentElement!;
    const observer = new ResizeObserver(() => {
      setPanelHeight(Math.ceil(editor.getBoundingClientRect().bottom - card.getBoundingClientRect().top));
    });
    observer.observe(card);
    observer.observe(editor);
    return () => observer.disconnect();
  }, []);
  const selectedIndex = draft.shots.findIndex(s => s.id === selected);
  const selectedShot = draft.shots[selectedIndex];
  const previousFinish = draft.shots[selectedIndex - 1]?.end;
  const startsAtPreviousFinish = previousFinish && selectedShot?.pos?.[0] === previousFinish[0] && selectedShot.pos[1] === previousFinish[1];
  const name = (club: string) => bag.clubs.find(c => c.id === club)?.name ?? club;
  const base = viewTee(hole, teeId);
  const pin = draft.pin ?? hole.green.center;
  const update = (fn: (h: HoleState) => void) => setDraft(h => { const n = structuredClone(h); fn(n); return n; });
  const choose = (id: string | null, shots = draft.shots) => {
    setSelected(id);
    setPoint(firstPoint(shots.find(s => s.id === id)));
    setClubs(false);
    setSplitting(false);
    setDeleteConfirm(null);
    setRecenter(n => n + 1);
  };
  const move = (key: 'pos' | 'end', pos: LngLat) => {
    if (!selectedShot) return;
    const other = key === 'pos' ? 'end' : 'pos';
    setSplitting(false);
    setPoint(!selectedShot[key] && !selectedShot[other] ? other : key);
    update(h => {
      const s = h.shots.find(s => s.id === selected); if (!s) return;
      s[key] = pos; s.origin = 'manual';
      if (key === 'pos') { s.startSource = 'manual'; s.acc = 0; }
      if (key === 'end') {
        s.endAcc = null;
        delete s.endT;
        if (s === h.shots.at(-1)) h.log = h.log.filter(op => op !== 'holed');
      }
    });
  };
  const add = () => {
    const index = selected ? draft.shots.findIndex(s => s.id === selected) + 1 : draft.shots.length;
    const n = draftMapShot(draft, hole, teeId, index, selectedShot?.club ?? bag.clubs.find(c => c.on)?.id ?? 'dr', bag, here);
    setDraft(n); choose(n.shots[index].id!, n.shots);
  };
  const addedShot = draft.shots.length > expected.current.shots.length;
  const split = (stop: LngLat) => {
    if (!selected) return;
    try {
      const index = draft.shots.findIndex(s => s.id === selected), n = splitEditedShot(draft, hole.number, selected, stop, bag);
      setStops(history => [...history, { draft, selected }]);
      setDraft(n); setSelected(n.shots[index + 1].id!); setError(''); setDeleteConfirm(null); setRecenter(n => n + 1);
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to split this shot.'); }
  };
  const addMissed = () => {
    if (!missed) return;
    setDraft(h => appendShot(h, hole.number, missed.shot));
    if (missed.split) { setSelected(missed.shot.id!); setStops([]); setSplitting(true); }
    setRecenter(n => n + 1);
  };
  const undoStop = () => {
    const previous = stops.at(-1); if (!previous) return;
    setDraft(previous.draft); setSelected(previous.selected); setStops(stops.slice(0, -1)); setError(''); setRecenter(n => n + 1);
  };
  const save = (finish = false) => { try { (finish && onFinish ? onFinish : onSave)(expected.current, { ...draft, adj: draft.adj - (replaceAdjustment && addedShot ? 1 : 0) }); } catch (e) { setError(e instanceof Error ? e.message : 'Unable to save this edit.'); } };
  const features = draft.shots.flatMap((s, i) => s.pos && s.end ? [{ id: shotId(s, i, hole.number), start: s.pos, end: s.end, selected: s.id === selected }] : []);
  const lines: [LngLat, LngLat][] = features.map(s => [s.start, s.end]);
  // Include nearby landmarks for a missing point, without drawing or saving an estimate.
  const focusPoints = selectedShot ? [
    selectedShot.pos ?? draft.shots[selectedIndex - 1]?.end ?? base,
    selectedShot.end ?? draft.shots[selectedIndex + 1]?.pos ?? pin,
  ] : [base, pin, ...(hole.green.polygon ?? []), ...draft.shots.flatMap(s => [s.pos, s.end].filter(p => p != null))];
  const shotTags = selectedShot ? [] : draft.shots.flatMap((s, i) => {
    const position = s.pos ?? s.end;
    if (!position) return [];
    return [{
      pos: position, text: s.pos ? String(i + 1) : `${i + 1} · Finish`, shotId: s.id, compact: true,
      actionLabel: `Edit shot ${i + 1}, ${name(s.club)}`,
    }];
  });
  const selectedYards = selectedShot ? shotYards(selectedShot) : null;
  return <div role="dialog" aria-modal="true" aria-label={`Edit hole ${hole.number}`} className="fixed inset-0 z-50 bg-[#1f3324] text-white">
    <div className="absolute inset-0 isolate">
      <MapBoundary><HoleMap hole={hole} from={base} here={null} pin={pin} target={null} review
        shotLines={lines} shotFeatures={features} recenter={recenter} padBottom={panelHeight}
        focusPoints={focusPoints} labels={[]} shotTags={shotTags}
        onSelectShot={choose} editing={selectedShot ? { start: selectedShot.pos, end: selectedShot.end, active: point, onPick: setPoint, onMove: move } : undefined}
        onTap={p => { if (splitting) split(p); else if (selectedShot) move(point, p); }} onClearTarget={() => {}} onPinMove={() => {}} /></MapBoundary>
    </div>
    <div className="absolute top-[calc(env(safe-area-inset-top)+0.75rem)] right-3 left-3 flex items-center justify-between gap-2">
      <div className="rounded-xl bg-black/80 px-3 py-2 text-xs backdrop-blur"><b>Hole {hole.number}</b><span className="ml-2 text-white/60">{selectedShot ? `Shot ${selectedIndex + 1}` : `Par ${hole.par}`}{activeHole && activeHole !== hole.number ? ` · playing ${activeHole}` : ''}</span></div>
      <div className="flex shrink-0 items-center gap-2">
        <button type="button" aria-label="Recenter map" onClick={() => setRecenter(n => n + 1)} className="grid size-11 place-items-center rounded-xl bg-black/80">
          <Crosshair className="size-4" />
        </button>
        <button type="button" onClick={onClose} className="min-h-11 rounded-xl bg-black/80 px-3 text-xs font-semibold">
          Cancel editing
        </button>
      </div>
    </div>
    <div ref={panel} className="absolute inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+1.25rem)] mx-auto max-w-lg">
      <div className="rounded-[20px] bg-[rgb(12_14_13/0.94)] p-2 shadow-xl backdrop-blur">
        {splitting ? <div className="px-2 pt-2">
          <div className="flex items-center justify-between gap-2"><b className="text-sm">Recover missed shots</b><span className="text-[10px] text-white/55">{draft.shots.length} shots</span>{stops.length > 0 && <button type="button" aria-label="Undo last ball stop" onClick={undoStop} className="min-h-11 text-xs text-[#d9e8cd]">Undo</button>}</div>
          <p className="my-2 text-xs leading-relaxed text-white/65">Tap each earlier ball stop, in order. The final finish is already set.</p>
        </div> : !selectedShot ? <div className="max-h-[48dvh] overflow-y-auto px-2 pt-1">
          <div className="flex items-center justify-between gap-3"><Stepper label="Strokes" value={holeScore(draft)} unit="stroke" onChange={n => update(h => { h.adj += n - holeScore(h); })} /><button type="button" onClick={add} className="min-h-11 px-2 text-xs text-[#d9e8cd]">+ Add shot</button></div>
          {draft.adj !== 0 && <p className="pb-1 text-[11px] text-white/65">{draft.adj > 0 ? `Includes ${count(draft.adj, 'untracked stroke')}` : `${count(-draft.adj, 'stroke')} fewer than recorded`}</p>}
          {missed && !draft.shots.some(s => s.id === missed.shot.id) && <button type="button" onClick={addMissed} className="mb-1 flex min-h-11 w-full items-center justify-between rounded-xl border border-[#f4cc85]/60 px-3 text-xs font-semibold text-[#f4cc85]"><span>{missed.text}</span><span>Add</span></button>}
          {draft.shots.length > 0 && <div className="max-h-[22dvh] overflow-y-auto divide-y divide-white/10">
            {draft.shots.map((s, i) => <div key={s.id} className="flex items-center gap-1">
              <button type="button" aria-label={`Edit shot ${i + 1}, ${name(s.club)}`} onClick={() => choose(s.id!)} className="min-h-11 min-w-0 flex-1 text-left text-xs"><b>{i + 1} · {shortName(name(s.club))}</b><span className={cn('ml-2', s.pos && s.end ? 'text-white/65' : 'text-[#ffcd74]')}>{shotLocationLabel(s)}</span></button>
              <label className="flex size-11 shrink-0 flex-col items-center justify-center gap-0.5 text-[8px] text-white/50"><input type="checkbox" aria-label={`Shot ${i + 1} mishit`} checked={s.mishit} onChange={e => update(h => { h.shots[i].mishit = e.target.checked; })} />Mishit</label>
              <button type="button" aria-label={`Split shot ${i + 1}`} disabled={!s.pos || !s.end} onClick={() => { setSelected(s.id!); setStops([]); setSplitting(true); setRecenter(n => n + 1); }} className="grid size-11 shrink-0 place-content-center text-xs text-white/70 disabled:opacity-25">Split</button>
              <button type="button" aria-label={deleteConfirm === s.id ? `Confirm delete shot ${i + 1}` : `Delete shot ${i + 1}`} onClick={() => { if (deleteConfirm !== s.id) return setDeleteConfirm(s.id!); setDraft(h => deleteEditedShot(h, s.id!)); setDeleteConfirm(null); }} className="grid size-11 shrink-0 place-content-center text-[#efb69e]">{deleteConfirm === s.id ? <span className="text-[10px]">Delete?</span> : <Trash2 className="size-4" />}</button>
            </div>)}
          </div>}
          <div className="my-2 grid grid-cols-2 gap-3">
            <Stepper label="Putts" name="Edit putt count" value={draft.putts} onChange={n => setDraft(h => setPuttCount(h, n))} />
            <Stepper label="Penalties" name="Edit penalties" value={draft.penalties} onChange={n => setDraft(h => setPenaltyCount(h, n))} />
          </div>
          {expected.current.adj > 0 && addedShot && <label className="flex min-h-11 items-center gap-2 text-[11px] text-white/65"><input type="checkbox" checked={replaceAdjustment} onChange={e => setReplaceAdjustment(e.target.checked)} />Replace one untracked stroke with this shot</label>}
          {onCancelTracking && <button type="button" onClick={onCancelTracking} className="min-h-11 w-full text-xs text-[#efb69e]">Cancel tracking</button>}
        </div> : <div className="px-1 pb-2">
          <div className="flex items-center justify-between gap-2">
            <p className="px-1 text-xs font-medium">{name(selectedShot.club)}{selectedYards != null && ` · ${Math.round(selectedYards)} yd`}</p>
            <button type="button" onClick={() => choose(null)} className="min-h-11 px-2 text-xs font-semibold text-[#d9e8cd]">All shots</button>
          </div>
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="Shot endpoints">
            {(['pos', 'end'] as const).map(key => <button key={key} type="button" aria-pressed={point === key} onClick={() => setPoint(key)}
              className={cn('min-h-11 rounded-xl border px-2 text-xs font-semibold', point === key ? 'border-[#ffb52e] bg-[#ffb52e]/15 text-[#ffcd74]' : 'border-white/15 bg-white/5 text-white')}>
              {selectedShot[key] ? '' : 'Set '}{key === 'pos' ? 'Start' : 'Finish'}
            </button>)}
          </div>
          {startsAtPreviousFinish && <p className="px-1 pt-2 text-xs text-white/75">Start is at the previous finish.</p>}
          {previousFinish && !startsAtPreviousFinish && <button type="button" className="min-h-11 px-1 text-xs underline" onClick={() => {
            update(h => {
              const shot = h.shots[selectedIndex], previous = h.shots[selectedIndex - 1];
              shot.pos = previous.end; shot.startSource = 'last-finish'; shot.origin = 'manual'; shot.acc = previous.endAcc ?? 0;
            });
            setPoint('end');
          }}>Use previous finish as start</button>}
          <p aria-live="polite" className="px-1 pt-2 text-xs text-white/65">Tap the map to {selectedShot[point] ? 'move' : 'place'} the {point === 'pos' ? 'start' : 'finish'}.</p>
        </div>}
        {error && <p role="alert" className="my-2 text-xs text-orange">{error}</p>}
        <div data-editor-bar className="flex items-center gap-2">
          {selectedShot && !splitting && <button type="button" aria-label="Change shot club" onClick={() => setClubs(true)} className="flex min-h-12 shrink-0 items-center gap-1.5 rounded-xl bg-white/5 px-3 text-sm font-medium"><span className="max-w-20 truncate">{shortName(name(selectedShot.club))}</span><ChevronDown className="size-3.5 text-white/50" /></button>}
          {splitting ? <button type="button" onClick={() => { setSplitting(false); setSelected(null); }} className="min-h-12 flex-1 rounded-xl bg-[#d9e8cd] px-3 text-sm font-semibold text-[#213d2b]">Review shots</button> : <button type="button" onClick={() => save(!selectedShot && !!onFinish)} disabled={!selectedShot && !!onFinish && !!draft.pendingShot} className="min-h-12 min-w-0 flex-1 rounded-xl bg-[#d9e8cd] px-3 text-sm font-semibold whitespace-nowrap text-[#213d2b] disabled:opacity-40">{!selectedShot && onFinish ? 'Finish hole' : 'Save changes'}</button>}
        </div>
      </div>
    </div>
    <ClubPicker bag={bag} selected={selectedShot?.club ?? null} open={clubs && !!selectedShot} onClose={() => setClubs(false)} onPick={club => { update(h => { const s = h.shots.find(s => s.id === selected); if (s) s.club = club; }); setClubs(false); }} />
  </div>;
}

/** A count with − and + you can hit with a glove on; the number itself can still be typed. */
function Stepper({ label, name = label, value, unit, onChange }: { label: string; name?: string; value: number; unit?: string; onChange: (n: number) => void }) {
  const set = (n: number) => { if (Number.isSafeInteger(n) && n >= 0 && n <= 999) onChange(n); };
  const button = 'grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white/10 active:bg-white/20 disabled:opacity-30';
  const buttons = (middle: React.ReactNode) => <>
    <button type="button" aria-label={`${label}, one fewer`} disabled={value === 0} onClick={() => set(value - 1)} className={button}><Minus className="size-4" /></button>
    {middle}
    <button type="button" aria-label={`${label}, one more`} onClick={() => set(value + 1)} className={button}><Plus className="size-4" /></button>
  </>;
  if (unit) return <div role="group" aria-label={label} className="flex items-center gap-2">{buttons(<b className="min-w-16 text-center text-sm tabular-nums">{count(value, unit)}</b>)}</div>;
  return <div role="group" aria-label={label} className="text-[11px] text-white/65">{label}
    <div className="mt-1 flex items-center gap-1">{buttons(<input type="number" inputMode="numeric" aria-label={name} min="0" max="999" value={value}
      onFocus={e => e.target.select()} onChange={e => set(e.target.valueAsNumber)}
      className="h-11 w-full min-w-0 [appearance:textfield] rounded-xl bg-transparent text-center text-lg font-semibold text-white tabular-nums [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" />)}</div>
  </div>;
}
