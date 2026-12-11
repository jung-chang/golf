import { useCallback, useEffect, useRef, useState } from 'react';
import { distM, type LngLat } from '../lib/geo';
import { validFix } from '../lib/tracking';

export type Fix = { pos: LngLat; acc: number; t: number };
export function bestFix(fixes: Fix[], now: number): Fix | null {
  const recent = fixes.filter(f => validFix(f, now, Number.MAX_VALUE));
  const latest = recent.at(-1);
  if (!latest) return null;
  return recent.filter(f => distM(f.pos, latest.pos) <= f.acc + latest.acc)
    .reduce((a, b) => b.acc <= a.acc ? b : a, latest);
}
export function useGeolocation() {
  const fixes = useRef<Fix[]>([]);
  const settled = useRef<{ pos: LngLat; since: number } | null>(null);
  const [fix, setFix] = useState<Fix | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);
  const clear = useCallback(() => { fixes.current = []; settled.current = null; setFix(null); }, []);
  const push = useCallback((pos: LngLat, acc: number, t = Date.now()) => {
    const clock = Date.now(), f = { pos, acc, t };
    if (!validFix(f, clock, Number.MAX_VALUE)) return;
    const previous = fixes.current.at(-1);
    if (previous && t <= previous.t) return;
    if (!validFix(previous ?? null, clock, Number.MAX_VALUE)) settled.current = null;
    if (!settled.current || distM(settled.current.pos, pos) > Math.max(4, Math.min(acc, 8))) settled.current = { pos, since: clock };
    fixes.current = [...fixes.current.slice(-9), f];
    setFix(bestFix(fixes.current, clock)); setError(null); setNow(clock);
  }, []);
  useEffect(() => {
    const timer = setInterval(() => {
      const clock = Date.now(); setNow(clock);
      // The most accurate sample can expire before a newer, still usable one.
      setFix(bestFix(fixes.current, clock));
    }, 500);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    const provider = navigator.geolocation;
    if (!provider) { setError('No GPS on this device'); return; }
    let id: number | undefined;
    let generation = 0;
    const stop = () => {
      generation++;
      if (id !== undefined) provider.clearWatch(id);
      id = undefined;
    };
    const watch = () => {
      stop();
      clear();
      if (document.visibilityState !== 'visible') return;
      const started = Date.now(), active = generation;
      const isCurrent = () => active === generation && document.visibilityState === 'visible';
      id = provider.watchPosition(p => {
        if (isCurrent() && p.timestamp >= started) push([p.coords.longitude, p.coords.latitude], p.coords.accuracy, p.timestamp);
      }, e => {
        if (isCurrent()) { clear(); setError(e.message || 'Location unavailable'); }
      }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
    };
    watch(); document.addEventListener('visibilitychange', watch);
    return () => { stop(); document.removeEventListener('visibilitychange', watch); };
  }, [push, clear]);
  return { fix, error, settledMs: fix && settled.current ? Math.max(0, now - settled.current.since) : 0 };
}
export function useWakeLock() {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null, disposed = false;
    const get = () => navigator.wakeLock?.request('screen').then(l => { if (disposed) void l.release(); else lock = l; }).catch(() => {});
    const onVis = () => { if (document.visibilityState === 'visible') get(); };
    get(); document.addEventListener('visibilitychange', onVis);
    return () => { disposed = true; document.removeEventListener('visibilitychange', onVis); void lock?.release(); };
  }, []);
}
