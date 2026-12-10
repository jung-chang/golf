// Shot tracking sync: each member's rounds and bag.
import { Hono } from 'hono';
import { z } from 'zod';
import { Bag, ImportedGolf, Round } from '../src/schemas/round';
import { defaultBag } from '../src/lib/clubs';
import type { AppEnv } from './env';

const app = new Hono<AppEnv>();

export const bad = (error: z.ZodError) => ({ error: 'invalid', issues: error.issues.slice(0, 10) });

app.get('/rounds', async (c) => {
  const { results } = await c.env.DB.prepare('SELECT data FROM rounds WHERE email = ? ORDER BY date DESC')
    .bind(c.get('email')).all<{ data: string }>();
  return c.json(results.map((r) => JSON.parse(r.data)));
});

app.put('/rounds/:id', async (c) => {
  const parsed = Round.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(bad(parsed.error), 400);
  const r = parsed.data;
  if (r.id !== c.req.param('id')) return c.json({ error: 'id mismatch' }, 400);
  // Keep whichever copy was edited last (phone and laptop may both have it).
  // The email check stops one member overwriting another's round.
  await c.env.DB.prepare(
    `INSERT INTO rounds (id, email, date, course_id, data, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT(id) DO UPDATE SET date = ?3, course_id = ?4, data = ?5, updated_at = ?6
     WHERE rounds.email = ?2 AND excluded.updated_at >= rounds.updated_at`,
  ).bind(r.id, c.get('email'), r.date, r.courseId, JSON.stringify(r), r.updatedAt).run();
  return c.json({ ok: true });
});

app.delete('/rounds/:id', async (c) => {
  await c.env.DB.prepare('DELETE FROM rounds WHERE id = ? AND email = ?').bind(c.req.param('id'), c.get('email')).run();
  return c.json({ ok: true });
});

const upsertSetting = `INSERT INTO settings (email, key, data) VALUES (?1, ?2, ?3)
  ON CONFLICT(email, key) DO UPDATE SET data = excluded.data`;

app.get('/bag', async (c) => {
  const { results } = await c.env.DB.prepare("SELECT key, data FROM settings WHERE email = ? AND key IN ('bag', '18birdies')")
    .bind(c.get('email')).all<{ key: string; data: string }>();
  const bag = results.find(row => row.key === 'bag');
  const archive = results.find(row => row.key === '18birdies');
  if (!archive) return c.json(bag ? JSON.parse(bag.data) : null);

  const preferences: Bag = bag ? JSON.parse(bag.data) : defaultBag();
  const imported = ImportedGolf.parse(JSON.parse(archive.data));
  return c.json({
    ...preferences,
    ...imported,
    updatedAt: [preferences.updatedAt, imported.updatedAt].sort().at(-1),
  });
});

app.put('/bag', async (c) => {
  const parsed = Bag.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(bad(parsed.error), 400);
  const { importedRounds, importedShots, ...bag } = parsed.data;
  const email = c.get('email');
  const db = c.env.DB;

  // Keep history in a separate row so clients unaware of imports can still save their bag.
  if (importedRounds?.length || importedShots?.length) {
    let saved = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      const row = await db.prepare("SELECT data FROM settings WHERE email = ? AND key = '18birdies'")
        .bind(email).first<{ data: string }>();
      const previous = row ? ImportedGolf.parse(JSON.parse(row.data)) : { updatedAt: bag.updatedAt };
      const cards = new Map([...(previous.importedRounds ?? []), ...(importedRounds ?? [])].map(r => [r.id, r]));
      const shots = new Map([...(previous.importedShots ?? []), ...(importedShots ?? [])].map(s => [s.id, s]));
      const merged = { importedRounds: [...cards.values()], importedShots: [...shots.values()] };
      if (row && JSON.stringify({ importedRounds: previous.importedRounds, importedShots: previous.importedShots }) === JSON.stringify(merged)) {
        saved = true;
        break;
      }
      const archive = ImportedGolf.safeParse({ ...merged, updatedAt: new Date().toISOString() });
      if (!archive.success) return c.json(bad(archive.error), 422);
      const data = JSON.stringify(archive.data);
      // Re-read and merge when another device saves between the read and write.
      const result = row
        ? await db.prepare("UPDATE settings SET data = ?1 WHERE email = ?2 AND key = '18birdies' AND data = ?3").bind(data, email, row.data).run()
        : await db.prepare("INSERT OR IGNORE INTO settings (email, key, data) VALUES (?, '18birdies', ?)").bind(email, data).run();
      if (result.meta.changes) {
        saved = true;
        break;
      }
    }
    if (!saved) return c.json({ error: 'History changed while saving. Retry sync.' }, 503);
  }
  await db.prepare(upsertSetting).bind(email, 'bag', JSON.stringify(bag)).run();
  return c.json({ ok: true });
});

export default app;
