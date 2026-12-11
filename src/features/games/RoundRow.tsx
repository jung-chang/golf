// A round in your history: when, where, and the score. Opens its scorecard.
import { Users } from 'lucide-react';
import type { PlayedRound } from '@/lib/history';
import { fmtToPar } from '@/lib/round';
import { cn } from '@/lib/utils';

export const courseLabel = (name: string) => name.replace(/ Golf Course$/, '');

export function RoundRow({ round: r }: { round: PlayedRound }) {
  const d = new Date(r.t);
  const detail = [r.tees, r.holes === 18 ? null : `${r.holes} holes`, r.source === '18Birdies' ? '18Birdies' : null].filter(Boolean).join(' · ');
  return (
    <a href={`#golf/round/${encodeURIComponent(r.id)}`} className="flex items-center gap-3 rounded-2xl border bg-card p-3 active:bg-accent">
      <span className="grid w-12 shrink-0 place-items-center rounded-xl bg-secondary py-1.5 leading-none text-secondary-foreground">
        <span className="text-[0.625rem] font-semibold tracking-wide uppercase">{d.toLocaleDateString('en-US', { month: 'short' })}</span>
        <span className="mt-0.5 text-xl font-bold">{d.getDate()}</span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 truncate font-semibold">
          {courseLabel(r.course)}
          {r.gameId && <Users className="size-3.5 shrink-0 text-muted-foreground" aria-label="Group game" />}
        </span>
        <span className="block truncate text-sm text-muted-foreground">
          {!r.done ? <span className="font-medium text-orange-strong">In progress · thru {r.holes}</span> : detail || 'Round'}
        </span>
      </span>
      <span className="text-right">
        <span className="block text-xl font-bold tabular-nums">{r.score || '–'}</span>
        {r.holes > 0 && <span className={cn('block text-xs font-semibold tabular-nums', r.toPar <= 0 ? 'text-primary' : 'text-muted-foreground')}>{fmtToPar(r.toPar)}</span>}
      </span>
    </a>
  );
}
