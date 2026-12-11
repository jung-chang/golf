// Rounds and the bag: what's stored on the phone, synced to D1, and backed up.
import { z } from 'zod';
import { LngLat } from './course';

export const Shot = z.object({
  id: z.string().optional(), // stable for new shots; old rounds retain their geometry
  club: z.string(),
  pos: LngLat.nullable(), // unknown starts count toward score without inventing a position
  end: LngLat.nullable(), // explicit saved finish; legacy rounds may contain inferred finishes
  acc: z.number().nonnegative(), // GPS accuracy, meters
  t: z.number(), // epoch ms
  mishit: z.boolean().default(false),
  origin: z.enum(['gps', 'manual', 'recovered']).optional(),
  endAcc: z.number().nonnegative().nullable().optional(),
  endT: z.number().optional(),
  startSource: z.enum(['gps', 'tee', 'last-finish', 'manual', 'unknown']).optional(),
});

export const HoleState = z.object({
  trackingVersion: z.literal(2).optional(),
  pendingShot: Shot.optional(), // persisted start; saving its finish counts the stroke once
  completed: z.boolean().optional(),
  shots: z.array(Shot),
  correction: Shot.optional(), // undone stroke, kept until corrected or explicitly discarded
  puttStarts: z.array(Shot.nullable()).optional(), // saved putt positions for corrections; absent in older rounds
  putts: z.number().int().nonnegative(),
  penalties: z.number().int().nonnegative(),
  adj: z.number().int(), // manual +/- for strokes not marked
  pin: LngLat.nullable(),
  log: z.array(z.enum(['shot', 'putt', 'pen', 'holed'])), // for undo
});

export const Round = z.object({
  id: z.string().min(1),
  courseId: z.string(),
  courseName: z.string(),
  gameId: z.string().optional(), // started from a group game: its score shows on that game's leaderboard
  teeId: z.string(),
  teeName: z.string(),
  rating: z.number().optional(),
  slope: z.number().optional(),
  date: z.iso.datetime(),
  pars: z.record(z.string(), z.number().int()), // by hole number
  holes: z.record(z.string(), HoleState),
  current: z.number().int(),
  done: z.boolean(),
  updatedAt: z.iso.datetime(),
});

export const Club = z.object({
  id: z.string(),
  name: z.string().min(1),
  stock: z.number().positive().nullable(), // typical full-swing total yards
  on: z.boolean(),
});

export const ImportedClubShot = z.object({
  id: z.string().min(1).max(200),
  club: z.string().min(1).max(24),
  course: z.string().min(1).max(160),
  hole: z.number().int().min(1).max(36),
  time: z.number().int().min(0).max(8.64e15),
  start: LngLat,
  end: LngLat,
  yards: z.number().nonnegative().max(1000),
});

export const ImportedClubRound = z.object({
  id: z.string().min(1).max(200),
  course: z.string().min(1).max(160),
  time: z.number().int().min(0).max(8.64e15),
  holes: z.number().int().min(1).max(36),
  score: z.number().int().positive(),
  toPar: z.number().int(),
  holeScores: z.record(z.string().regex(/^[1-9][0-9]?$/), z.number().int().positive()).optional(),
});

export const ImportedGolf = z.object({
  importedRounds: z.array(ImportedClubRound).max(1000).optional(),
  importedShots: z.array(ImportedClubShot).max(5000).optional(),
  updatedAt: z.iso.datetime(),
});

export const Bag = ImportedGolf.extend({
  clubs: z.array(Club),
  useTracked: z.boolean(),
});

export const Backup = z.object({
  rounds: z.array(Round),
  bag: Bag,
});

export type Shot = z.infer<typeof Shot>;
export type HoleState = z.infer<typeof HoleState>;
export type Round = z.infer<typeof Round>;
export type Club = z.infer<typeof Club>;
export type Bag = z.infer<typeof Bag>;
export type Backup = z.infer<typeof Backup>;

export type ImportedClubShot = z.infer<typeof ImportedClubShot>;
export type ImportedClubRound = z.infer<typeof ImportedClubRound>;
