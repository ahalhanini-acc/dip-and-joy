import { numeric, timestamp, uuid } from 'drizzle-orm/pg-core';

/** All timestamps are timestamptz, stored in UTC, displayed in Asia/Amman. */
export const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const pk = () => uuid('id').primaryKey().defaultRandom();

/** Money: JOD with 3 decimals. NEVER float. */
export const money = (name: string) => numeric(name, { precision: 14, scale: 3 });

/** Stock / recipe quantities. */
export const quantity = (name: string) => numeric(name, { precision: 14, scale: 4 });

/** Per-unit cost (weighted-average valuation needs more precision than money). */
export const unitCost = (name: string) => numeric(name, { precision: 18, scale: 6 });

/** Percentages, e.g. 16.0000 (%). */
export const percent = (name: string) => numeric(name, { precision: 7, scale: 4 });

/** Unit conversion factors. */
export const factor = (name: string) => numeric(name, { precision: 20, scale: 10 });

export const createdAt = () => tstz('created_at').notNull().defaultNow();
export const updatedAt = () =>
  tstz('updated_at')
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());
/** Soft deletion for master data (Section 0.4). */
export const deletedAt = () => tstz('deleted_at');
