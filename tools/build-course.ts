// Build a course file from a source config:
//   pnpm course:build tools/sources/<course>.json [--no-elevation]
//
// Geometry comes from OpenStreetMap (golf=hole/green/tee/bunker/...), the
// scorecard (par, hcp, yards per tee) from the source config, and elevation
// from the USGS 3DEP elevation service (US only). Writes courses/<id>.json, checked
// against the same Zod schema the app uses.
import { readFile, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { bearing, centroid, distM, frontBack, lineLengthM, M_TO_YD, nearestOnLine, offset, pointInPolygon, type LngLat } from '../src/lib/geo';
import { Course, Hole, LngLat as LngLatSchema, Tee } from '../src/schemas/course';

const Source = z.object({
  id: z.string(),
  name: z.string(),
  locality: z.string().optional(),
  scorecard: z.string().optional(), // where the par/hcp/yards came from
  // `course` or `bbox` [south, west, north, east] says where to look; omit `osm` when every hole is traced.
  osm: z.object({
    course: z.string().regex(/^(way|relation)\/\d+$/).optional(),
    bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
    holes: z.array(z.string()).optional(),
  }).refine((o) => o.course || o.bbox, 'osm needs course or bbox').optional(),
  tees: z.array(Tee).min(1),
  holes: z.array(z.object({
    number: z.number().int(),
    par: z.number().int(),
    hcp: z.number().int().optional(),
    yards: z.record(z.string(), z.number()).optional(),
    teePos: z.record(z.string(), LngLatSchema).optional(), // override a tee when OSM is wrong
    greenCenter: LngLatSchema.optional(),
    osmHole: z.string().regex(/^way\/\d+$/).optional(), // when the OSM way has no usable ref
    // Traced from satellite imagery when OSM lacks the hole or shows an old layout.
    traced: z.object({
      path: z.array(LngLatSchema).min(2),
      green: z.array(LngLatSchema).min(3),
      teeBoxes: z.array(LngLatSchema), // box centers; empty = tees unknown, so none are written
    }).optional(),
  })),
});

const UA = 'self-hosted golf PWA course builder';
const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

type OsmEl = { type: string; id: number; tags?: Record<string, string>; geometry?: { lat: number; lon: number }[]; bounds?: { minlat: number; minlon: number; maxlat: number; maxlon: number } };

async function overpass(query: string): Promise<OsmEl[]> {
  for (const url of OVERPASS) {
    try {
      // GET + a descriptive User-Agent: overpass-api.de rejects curl-style POSTs with 406.
      const res = await fetch(`${url}?data=${encodeURIComponent(query)}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(60_000) });
      if (res.ok) return ((await res.json()) as { elements: OsmEl[] }).elements;
      console.warn(`overpass ${url}: HTTP ${res.status}`);
    } catch (e) {
      console.warn(`overpass ${url}: ${(e as Error).message}`);
    }
  }
  throw new Error('all Overpass servers failed');
}

// One request takes many points, so lookups made together are sent together.
const DEM = 'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/getSamples';
type Lookup = { pos: LngLat; done: (ft: number | undefined) => void };
let queue: Lookup[] = [];

function elevationFt(pos: LngLat): Promise<number | undefined> {
  return new Promise((done) => {
    if (!queue.length) setTimeout(flushElevations, 0);
    queue.push({ pos, done });
  });
}

function flushElevations() {
  const all = queue;
  queue = [];
  for (let i = 0; i < all.length; i += 50) void sampleElevations(all.slice(i, i + 50));
}

async function sampleElevations(batch: Lookup[]) {
  const params = new URLSearchParams({
    geometry: JSON.stringify({ points: batch.map((b) => b.pos), spatialReference: { wkid: 4326 } }),
    geometryType: 'esriGeometryMultipoint', returnFirstValueOnly: 'true', interpolation: 'RSP_BilinearInterpolation', f: 'json',
  });
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(DEM, { method: 'POST', body: params, headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(60_000) });
      const { samples } = (await res.json()) as { samples: { locationId: number; value: string }[] };
      const metres = new Map(samples.map((x) => [x.locationId, Number(x.value)]));
      batch.forEach((b, n) => {
        const ft = (metres.get(n) ?? NaN) * 3.28084;
        b.done(Number.isFinite(ft) && ft > -1000 ? Math.round(ft * 10) / 10 : undefined);
      });
      return;
    } catch { /* retry */ }
  }
  console.warn(`elevation: ${batch.length} points failed`);
  batch.forEach((b) => b.done(undefined));
}

const geom = (el: OsmEl): LngLat[] => (el.geometry ?? []).map((p) => [p.lon, p.lat]);
const closed = (pts: LngLat[]) => (pts.length > 2 && distM(pts[0], pts.at(-1)!) < 0.01 ? pts.slice(0, -1) : pts);
const r6 = (p: LngLat): LngLat => [+p[0].toFixed(6), +p[1].toFixed(6)];

// --- main ------------------------------------------------------------------

const args = process.argv.slice(2);
const srcPath = args.find((a) => !a.startsWith('--'));
const withElevation = !args.includes('--no-elevation');
if (!srcPath) {
  console.error('usage: pnpm course:build tools/sources/<course>.json [--no-elevation]');
  process.exit(1);
}
const src = Source.parse(JSON.parse(await readFile(srcPath, 'utf8')));

let outline: LngLat[] | null = null;
let bbox = src.osm?.bbox;
if (src.osm?.course && !bbox) {
  const [osmType, osmId] = src.osm.course.split('/');
  const courseEl = (await overpass(`[out:json][timeout:25];${osmType}(${osmId});out geom;`))[0];
  if (!courseEl?.bounds) throw new Error(`OSM ${src.osm.course} not found`);
  if (osmType === 'way') outline = closed(geom(courseEl));
  const b = courseEl.bounds, pad = 0.001;
  bbox = [b.minlat - pad, b.minlon - pad, b.maxlat + pad, b.maxlon + pad];
}
const feat = bbox ? await overpass(`[out:json][timeout:25];nwr["golf"](${bbox.join(',')});out geom tags;`) : [];
const ways = (t: string) => feat.filter((e) => e.type === 'way' && e.tags?.golf === t);

// Course outlines are often loose, so only use one to break ties when the bbox
// holds two holes with the same number (e.g. a neighbouring course).
let holeWays = ways('hole');
const only = src.osm?.holes;
if (only) holeWays = holeWays.filter((h) => only.includes(`way/${h.id}`));
const inside = (h: OsmEl) => !outline || pointInPolygon(centroid(geom(h)), outline);
const pickHole = (n: number) => {
  const card = src.holes.find((h) => h.number === n);
  if (card?.traced) return undefined;
  if (card?.osmHole) return ways('hole').find((h) => `way/${h.id}` === card.osmHole);
  const ws = holeWays.filter((h) => h.tags?.ref === String(n));
  return ws.find(inside) ?? ws[0];
};

const greens = ways('green').map((e) => closed(geom(e)));
const teeBoxes = ways('tee').map((e) => closed(geom(e)));
const FEATURE = { bunker: 'bunker', water_hazard: 'water', lateral_water_hazard: 'water', fairway: 'fairway' } as const;
const features = feat
  .filter((e) => e.type === 'way' && (e.tags?.golf ?? '') in FEATURE)
  .map((e) => ({ type: FEATURE[e.tags!.golf as keyof typeof FEATURE], polygon: closed(geom(e)) }));

// Give each tee box to one hole: the hole whose start it is nearest, counting
// boxes beside the first stretch of a line (forward tees) as well as behind it.
const teeHole = new Map<LngLat[], OsmEl>();
for (const poly of teeBoxes) {
  const c = centroid(poly);
  let best: OsmEl | null = null, bestD = 120;
  for (const card of src.holes) {
    const h = pickHole(card.number);
    if (!h) continue;
    const p = geom(h);
    const near = nearestOnLine(c, p);
    const d = Math.min(distM(c, p[0]), near.along < lineLengthM(p) * 0.3 ? near.d : Infinity);
    if (d < bestD) { best = h; bestD = d; }
  }
  if (best) teeHole.set(poly, best);
}

const holes: Hole[] = [];
const elevations: Promise<void>[] = [];
const report: string[] = [];
for (const card of src.holes) {
  const way = pickHole(card.number);
  const { traced } = card;
  if (!way && !traced) {
    console.warn(`hole ${card.number}: no golf=hole way in OSM, skipped`);
    continue;
  }
  const path = traced?.path ?? geom(way!);
  const end = path.at(-1)!;
  const green = traced?.green ?? greens.find((g) => pointInPolygon(end, g))
    ?? greens.reduce((best, g) => (distM(centroid(g), end) < distM(centroid(best), end) ? g : best));
  const center = card.greenCenter ?? centroid(green);

  // Candidate tee boxes with yardage measured like a scorecard: straight to the
  // next bend in the line, then along it. Boxes far off the line belong to a
  // neighbouring hole or a driving range.
  const yardsFrom = (c: LngLat) => {
    const { along } = nearestOnLine(c, path);
    const next = path.findIndex((_, i) => i > 0 && lineLengthM(path.slice(0, i + 1)) > along);
    const bend = next < 0 ? path.length - 1 : next;
    return (distM(c, path[bend]) + lineLengthM(path.slice(bend))) * M_TO_YD;
  };
  const centers = traced?.teeBoxes ?? teeBoxes.filter((poly) => teeHole.get(poly) === way).map(centroid).filter((c) => nearestOnLine(c, path).d < 70);
  // Mappers start the line on the back tee, even when they don't draw its box.
  if (!traced && centers.every((c) => distM(c, path[0]) > 15)) centers.push(path[0]);
  const boxes = centers.map((c) => ({ pos: c, yd: yardsFrom(c) }));

  // Each scorecard tee gets the box whose length best fits its yardage.
  const tees: NonNullable<Hole['tees']> = {};
  const cmp: string[] = [];
  for (const t of src.tees) {
    const want = card.yards?.[t.id];
    const fixed = card.teePos?.[t.id];
    if (!fixed && !boxes.length) continue;
    const box = fixed
      ? { pos: fixed, yd: yardsFrom(fixed) }
      : want ? boxes.reduce((a, c) => (Math.abs(c.yd - want) < Math.abs(a.yd - want) ? c : a)) : boxes[0];
    tees[t.id] = { pos: r6(box.pos) };
    cmp.push(`${t.id} ${want ?? '-'}/${Math.round(box.yd)}`);
  }

  const hole: Hole = {
    number: card.number,
    par: card.par,
    ...(card.hcp && { hcp: card.hcp }),
    ...(card.yards && { yards: card.yards }),
    ...(Object.keys(tees).length && { tees }),
    green: { center: r6(center), polygon: green.map(r6) },
    path: path.map(r6),
    // Mapped hazards near a traced hole may belong to the old layout, so leave them out.
    features: traced ? [] : features.filter((f) => nearestOnLine(centroid(f.polygon), path).d < 45).map((f) => ({ ...f, polygon: f.polygon.map(r6) })),
  };

  if (withElevation) {
    // Sample the green along the approach (front/back) and across it (left/right),
    // 2 m inside the edges, so the app can say which way it tilts.
    const axis = bearing(path.at(-2) ?? path[0], center);
    const sample = (brg: number) => {
      const { back } = frontBack(center, offset(center, brg, 80), green);
      return elevationFt(offset(center, brg, Math.max(1, back - 2)));
    };
    elevations.push(
      ...Object.values(tees).map(async (t) => { t.elevFt = await elevationFt(t.pos); }),
      Promise.all([elevationFt(center), ...[180, 0, -90, 90].map((turn) => sample(axis + turn))]).then(([c, front, back, left, right]) => {
        if (c != null) hole.green.elevFt = { center: c, front, back, left, right };
      }),
    );
  }
  holes.push(hole);
  report.push(`  #${String(card.number).padStart(2)} par ${card.par}  card/mapped yd: ${cmp.join('  ')}`);
}

await Promise.all(elevations);

const course = Course.parse({
  id: src.id,
  name: src.name,
  locality: src.locality,
  attribution: `${src.osm ? 'Map data © OpenStreetMap contributors (ODbL)' : 'Traced from Esri World Imagery'}${src.osm && src.holes.some((h) => h.traced) ? '; some holes traced from Esri World Imagery' : ''}${withElevation ? '; elevation USGS 3DEP' : ''}`,
  tees: src.tees,
  holes,
});
const out = `courses/${course.id}.json`;
await writeFile(out, JSON.stringify(course) + '\n');
console.log(`\n${course.name}: ${holes.length} holes, par ${holes.reduce((s, h) => s + h.par, 0)} → ${out}`);
console.log(report.join('\n'));
