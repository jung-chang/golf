// Thin React wrapper around uPlot: rebuilds when data/options change, resizes with its box.
import { useEffect, useRef } from 'react';
import uPlot from 'uplot';
import { useResolvedTheme } from '@/lib/theme';

export function Chart({ data, series, height = 220, yLabel, time = true, yRange }: {
  data: uPlot.AlignedData;
  series: uPlot.Series[];
  height?: number;
  time?: boolean;
  yLabel?: string;
  yRange?: [number, number]; // fixed y axis (e.g. 0–100 for a percentage)
}) {
  const box = useRef<HTMLDivElement>(null);
  const theme = useResolvedTheme();
  useEffect(() => {
    const el = box.current!;
    const css = getComputedStyle(el);
    const fg = css.getPropertyValue('--muted-foreground').trim() || '#666';
    const grid = css.getPropertyValue('--border').trim() || '#ddd';
    const axis = { stroke: fg, grid: { stroke: grid, width: 1 }, ticks: { stroke: grid }, font: '11px system-ui, sans-serif' };
    const plot = new uPlot({
      width: el.clientWidth,
      height,
      scales: { x: { time }, ...(yRange && { y: { range: yRange } }) },
      series: [{}, ...series],
      axes: [axis, { ...axis, label: yLabel, size: 50 }],
      legend: { show: false },
      cursor: { drag: { x: false, y: false } },
    }, data, el);
    const ro = new ResizeObserver(() => plot.setSize({ width: el.clientWidth, height }));
    ro.observe(el);
    return () => { ro.disconnect(); plot.destroy(); };
  }, [data, series, height, yLabel, time, theme, yRange?.[0], yRange?.[1]]);
  return <div ref={box} className="-mx-1" />;
}
