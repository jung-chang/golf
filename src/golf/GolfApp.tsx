// Shot tracking, loaded only when opened. A round's scorecard (Games tab), Trends and the bag (You tab) sit
// inside the app; Play takes the whole screen.
import { lazy, Suspense, useEffect } from 'react';
import { go } from '@/lib/nav';
import { load, useStore } from '@/lib/store';
import { RoundDetail } from './RoundDetail';
import { BagPage } from './Bag';
import { LoadError, LoadingScreen } from '@/components/data-status';

// The map (MapLibre, ~1 MB) only loads when you play; charts (uPlot) only with Trends.
const Play = lazy(() => import('../play/Play').then((m) => ({ default: m.Play })));
const Trends = lazy(() => import('./Trends'));
const ClubPage = lazy(() => import('./Clubs').then((m) => ({ default: m.ClubPage })));

function decodeRouteArg(value: string) {
  try { return decodeURIComponent(value); } catch { return value; }
}

export default function Golf({ page, arg }: { page?: string; arg?: string }) {
  const loaded = useStore((s) => s.loaded);
  const error = useStore((s) => s.error);
  const savedMember = useStore((s) => s.savedMember);
  useEffect(() => { void load(); }, []);
  // Old links (#golf, #golf/start) now live under Games.
  const moved = page !== 'round' && page !== 'trends' && page !== 'progress' && page !== 'clubs' && page !== 'club' && page !== 'bag';
  useEffect(() => { if (moved) location.replace('#games/past'); }, [moved]);
  if (!loaded) return error ? <LoadError message={error} savedMember={savedMember} /> : <LoadingScreen />;
  const id = decodeRouteArg(arg ?? '');
  if (page === 'round') return <RoundDetail id={id} />;
  if (page === 'bag') return <BagPage />;
  if (page === 'club') return <Suspense fallback={<LoadingScreen />}><ClubPage club={id} /></Suspense>;
  if (moved) return <LoadingScreen />;
  return <Suspense fallback={<LoadingScreen />}><Trends view={page === 'clubs' ? 'clubs' : 'scoring'} /></Suspense>;
}

/** Full screen: the round in progress, or back to your rounds if there isn't one. */
export function PlayScreen() {
  const loaded = useStore((s) => s.loaded);
  const activeId = useStore((s) => s.activeId);
  const error = useStore((s) => s.error);
  const savedMember = useStore((s) => s.savedMember);
  useEffect(() => { void load(); }, []);
  useEffect(() => { if (loaded && !activeId && location.hash === '#golf/play') go('games/past'); }, [loaded, activeId]);
  if (!loaded) return error ? <LoadError message={error} savedMember={savedMember} /> : <LoadingScreen />;
  if (!activeId) return <LoadingScreen label="Opening your rounds…" />;
  return <Suspense fallback={<LoadingScreen label="Loading the course map…" />}><Play key={activeId} roundId={activeId} /></Suspense>;
}
