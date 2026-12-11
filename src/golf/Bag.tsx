// Your bag: which clubs you carry, how far you think they go (stock), and how far they really go (tracked).
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, Download, ExternalLink, FileUp, Plus, RefreshCw, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Group, PageHeader, Row } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Drawer, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle } from '@/components/ui/drawer';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { clubStats, MIN_TRACKED, PUTTER } from '@/lib/clubs';
import { downloadBirdiesArchive } from '@/lib/birdies-download';
import { readBirdiesShots } from '@/lib/club-log';
import { go } from '@/lib/nav';
import { SyncStatus } from '@/components/data-status';
import { getState, saveBag, saveRound, useStore } from '@/lib/store';
import { Backup, type Club } from '@/schemas/round';

/** You → My bag: the clubs, then getting rounds in and out (18Birdies, backup). */
export function BagPage() {
  return (
    <div className="pb-8">
      <PageHeader back={() => go('profile')} title="My bag" />
      <div className="space-y-5 px-4 pt-2"><SyncStatus /><BagView /></div>
    </div>
  );
}

/** Both import methods update the scorecards and measured shots by ID. */
function applyBirdiesArchive(owner: string | null, archive: unknown) {
  const current = getState();
  if (!owner || current.owner !== owner || !current.loaded) throw new Error('Your golf account changed. Reopen My bag to try again.');
  const { shots, rounds } = readBirdiesShots(archive);
  const merged = new Map((current.bag.importedShots ?? []).map(s => [s.id, s]));
  const cards = new Map((current.bag.importedRounds ?? []).map(r => [r.id, r]));
  const before = merged.size;
  const cardsBefore = cards.size;
  for (const shot of shots) merged.set(shot.id, shot);
  for (const round of rounds) cards.set(round.id, round);
  if (merged.size > 5000 || cards.size > 1000) throw new Error('This archive exceeds the import limit.');
  if (!shots.length && !rounds.length) throw new Error('No usable rounds or shots were found in this archive.');
  saveBag({ ...current.bag, importedShots: [...merged.values()], importedRounds: [...cards.values()] });
  toast.success(`18Birdies history updated · ${cards.size - cardsBefore} new rounds · ${merged.size - before} new shots`);
}

async function import18Birdies(file: File) {
  try {
    const owner = getState().owner;
    applyBirdiesArchive(owner, JSON.parse(await file.text()));
  } catch (error) {
    toast.error(error instanceof SyntaxError ? 'Choose an 18Birdies JSON export.' : error instanceof Error ? error.message : 'Import failed.');
  }
}

function BirdiesSync() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const email = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  function setSheet(next: boolean) {
    if (!next) {
      request.current?.abort();
      request.current = null;
      if (email.current) email.current.value = '';
      if (password.current) password.current.value = '';
      setBusy(false);
      setError('');
    }
    setOpen(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current || !email.current || !password.current) return;
    const { owner, loaded } = getState();
    if (!owner || !loaded) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      const archive = downloadBirdiesArchive(email.current.value.trim(), password.current.value, controller.signal);
      event.currentTarget.reset();
      const data = await archive;
      if (controller.signal.aborted) return;
      applyBirdiesArchive(owner, data);
      setSheet(false);
    } catch (error) {
      if (!controller.signal.aborted) {
        setError(error instanceof Error && !['TypeError', 'SyntaxError', 'TimeoutError', 'AbortError'].includes(error.name)
          ? error.message : 'Could not reach 18Birdies. Try again or import an account JSON file.');
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  return <>
    <Row icon={<RefreshCw />} label="Sync from 18Birdies" sub="Import your rounds and tracked shots" onClick={() => setSheet(true)} />
    <Drawer open={open} onOpenChange={setSheet}>
      <DrawerContent>
        <form method="post" autoComplete="off" onSubmit={(event) => void submit(event)} aria-busy={busy} className="overflow-y-auto">
          <DrawerHeader>
            <DrawerTitle>Sync from 18Birdies</DrawerTitle>
            <DrawerDescription>Your browser sends your sign-in directly to 18Birdies for this import. Maybe Golf never saves it.</DrawerDescription>
          </DrawerHeader>
          <div className="grid gap-3 px-5 pt-2">
            <label className="grid gap-1 text-sm font-medium">18Birdies email
              <Input ref={email} type="email" autoComplete="off" autoCapitalize="none" className="h-11" maxLength={254} required disabled={busy} />
            </label>
            <label className="grid gap-1 text-sm font-medium">18Birdies password
              <Input ref={password} type="password" autoComplete="off" className="h-11" required disabled={busy} />
            </label>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </div>
          <DrawerFooter className="flex-row">
            <Button type="button" variant="outline" className="min-h-11 flex-1" onClick={() => setSheet(false)}>Cancel</Button>
            <Button type="submit" className="min-h-11 flex-[2]" disabled={busy}>{busy ? 'Importing…' : 'Import history'}</Button>
          </DrawerFooter>
        </form>
      </DrawerContent>
    </Drawer>
  </>;
}

function FileRow({ icon, label, sub, accept, onFile }: { icon: React.ReactNode; label: string; sub?: string; accept: string; onFile: (f: File) => void }) {
  return (
    <label className="flex min-h-12 w-full cursor-pointer items-center gap-3 px-4 py-2 focus-within:ring-2 focus-within:ring-ring active:bg-accent">
      <span className="grid size-8 shrink-0 place-content-center rounded-lg bg-accent text-accent-foreground [&_svg]:size-4">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[0.9375rem]">{label}</span>
        {sub && <span className="block text-sm text-muted-foreground">{sub}</span>}
      </span>
      <input type="file" accept={accept} className="sr-only" onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (f) onFile(f); }} />
    </label>
  );
}

export function BagView() {
  const bag = useStore((s) => s.bag);
  const rounds = useStore((s) => s.rounds);
  const stats = useMemo(() => clubStats(Object.values(rounds)), [rounds]);
  const [editing, setEditing] = useState<number | 'new' | null>(null);

  const update = (clubs: Club[]) => saveBag({ ...bag, clubs });
  const edit = (i: number, patch: Partial<Club>) => update(bag.clubs.map((c, j) => (i === j ? { ...c, ...patch } : c)));
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= bag.clubs.length) return;
    const c = [...bag.clubs];
    [c[i], c[j]] = [c[j], c[i]];
    update(c);
    setEditing(j);
  };
  const add = (name: string, stock: number | null) => {
    const club = { id: `c${Date.now().toString(36)}`, name, stock, on: true };
    update([...bag.clubs.filter((c) => c.id !== PUTTER), club, ...bag.clubs.filter((c) => c.id === PUTTER)]);
  };

  function exportBackup() {
    const s = getState();
    const data: Backup = { rounds: Object.values(s.rounds), bag: s.bag };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
    a.download = `golf-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  }

  async function importBackup(file: File) {
    const owner = getState().owner;
    let parsed;
    try { parsed = Backup.safeParse(JSON.parse(await file.text())); } catch { parsed = null; }
    if (!parsed?.success) return void toast.error("That file isn't a backup from this app");
    const current = getState();
    if (!owner || current.owner !== owner || !current.loaded) return;
    const have = current.rounds;
    let added = 0;
    for (const r of parsed.data.rounds) {
      if (!have[r.id] || r.updatedAt > have[r.id].updatedAt) { saveRound(r); added++; }
    }
    const currentBag = getState().bag;
    const { importedShots, importedRounds } = parsed.data.bag;
    const shots = new Map([...(currentBag.importedShots ?? []), ...(importedShots ?? [])].map(shot => [shot.id, shot]));
    const cards = new Map([...(currentBag.importedRounds ?? []), ...(importedRounds ?? [])].map(card => [card.id, card]));
    if (shots.size > 5000 || cards.size > 1000) {
      toast.error('Your rounds were imported. The bag was skipped because the merged 18Birdies history exceeds the import limit.');
      return;
    }
    saveBag({ ...parsed.data.bag, importedShots: [...shots.values()], importedRounds: [...cards.values()] });
    toast.success(`Imported ${added} ${added === 1 ? 'round' : 'rounds'} and your bag`);
  }

  const current = typeof editing === 'number' ? bag.clubs[editing] : undefined;

  return (
    <div className="space-y-5">
      <Group title="Clubs" aside={<span className="text-xs text-muted-foreground">tracked = median of your last 10</span>}>
        {bag.clubs.map((c, i) => {
          const st = stats[c.id];
          return (
            <Row
              key={c.id}
              label={<span className={c.on ? '' : 'text-muted-foreground line-through'}>{c.name}</span>}
              sub={c.id === PUTTER ? 'Putts are counted, not measured' : `Stock ${c.stock ?? '–'} y${st ? ` · ${st.n} ${st.n === 1 ? 'shot' : 'shots'}` : ''}`}
              value={st && c.id !== PUTTER ? <span className="font-semibold text-foreground">{Math.round(st.recent)} y</span> : undefined}
              onClick={() => setEditing(i)}
            />
          );
        })}
        <Row icon={<Plus />} label={<span className="text-primary">Add a club</span>} onClick={() => setEditing('new')} />
      </Group>

      <Group>
        <Row label="Suggest clubs from tracked distances" sub={`Once a club has ${MIN_TRACKED}+ shots; otherwise your stock yardage`}>
          <Switch checked={bag.useTracked} onCheckedChange={(v) => saveBag({ ...bag, useTracked: v })} aria-label="Suggest from tracked distances" />
        </Row>
      </Group>

      <Group title="18Birdies">
        <BirdiesSync />
        <div className="space-y-2 px-4 py-3">
          <Button asChild variant="outline" className="min-h-11">
            <a href="https://18birdies.com/download-account-data/" target="_blank" rel="noopener noreferrer">Download from 18Birdies <ExternalLink aria-hidden="true" /></a>
          </Button>
          <p className="text-sm text-muted-foreground">You can also download your account JSON and import it below.</p>
        </div>
        <FileRow icon={<FileUp />} label="Import 18Birdies JSON" sub={`${bag.importedRounds?.length ?? 0} rounds · ${bag.importedShots?.length ?? 0} shots imported`} accept=".json,application/json" onFile={(f) => void import18Birdies(f)} />
      </Group>

      <Group title="Backup">
        <Row icon={<Download />} label="Export a backup" onClick={exportBackup} />
        <FileRow icon={<Upload />} label="Restore a backup" accept="application/json" onFile={(f) => void importBackup(f)} />
      </Group>

      <ClubSheet
        open={editing !== null}
        onOpenChange={(o) => { if (!o) setEditing(null); }}
        club={current}
        isFirst={editing === 0}
        isLast={typeof editing === 'number' && editing === bag.clubs.length - 1}
        onSave={(name, stock, on) => {
          if (editing === 'new') add(name, stock);
          else if (typeof editing === 'number') edit(editing, { name, stock, on });
          setEditing(null);
        }}
        onMove={(d) => typeof editing === 'number' && move(editing, d)}
      />
    </div>
  );
}

/** Add or edit one club: name, stock yards, in the bag or not, and its place in the list. */
function ClubSheet({ open, onOpenChange, club, isFirst, isLast, onSave, onMove }: {
  open: boolean; onOpenChange: (o: boolean) => void; club?: Club; isFirst: boolean; isLast: boolean;
  onSave: (name: string, stock: number | null, on: boolean) => void; onMove: (d: -1 | 1) => void;
}) {
  const [name, setName] = useState('');
  const [stock, setStock] = useState('');
  const [on, setOn] = useState(true);
  const [key, setKey] = useState<string | undefined>();
  // Fill the form whenever a different club (or a new one) opens.
  const id = open ? club?.id ?? 'new' : undefined;
  if (id !== key) {
    setKey(id);
    setName(club?.name ?? '');
    setStock(club?.stock != null ? String(club.stock) : '');
    setOn(club?.on ?? true);
  }
  const putter = club?.id === PUTTER;

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>{club ? club.name : 'Add a club'}</DrawerTitle>
          <DrawerDescription>Stock is how far a normal full swing goes, carry plus roll.</DrawerDescription>
        </DrawerHeader>
        <div className="grid gap-4 px-5 pt-1">
          <div className="grid grid-cols-[1fr_7rem] gap-3">
            <div className="grid gap-2">
              <label htmlFor="club-name" className="text-sm font-medium">Club</label>
              <Input id="club-name" className="h-12 rounded-xl text-base" placeholder="e.g. 4 Hybrid" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            {!putter && (
              <div className="grid gap-2">
                <label htmlFor="club-stock" className="text-sm font-medium">Stock (y)</label>
                <Input id="club-stock" className="h-12 rounded-xl text-base tabular-nums" type="number" inputMode="numeric" value={stock} onChange={(e) => setStock(e.target.value)} />
              </div>
            )}
          </div>
          {club && (
            <>
              <label className="flex min-h-12 items-center justify-between gap-3 rounded-xl border bg-card px-4">
                <span className="text-sm font-medium">In my bag</span>
                <Switch checked={on} onCheckedChange={setOn} />
              </label>
              <div className="flex gap-2">
                <Button variant="outline" className="h-11 flex-1 rounded-xl" disabled={isFirst} onClick={() => onMove(-1)}><ArrowUp /> Move up</Button>
                <Button variant="outline" className="h-11 flex-1 rounded-xl" disabled={isLast} onClick={() => onMove(1)}><ArrowDown /> Move down</Button>
              </div>
            </>
          )}
        </div>
        <DrawerFooter className="flex-row">
          <Button variant="outline" className="h-12 flex-1 rounded-2xl" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button className="h-12 flex-[2] rounded-2xl text-base" disabled={!name.trim()}
            onClick={() => onSave(name.trim(), stock ? Number(stock) : null, on)}>
            {club ? 'Save' : 'Add club'}
          </Button>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}
