import type { Database } from '@dj/db';
import { inventoryLocations, products } from '@dj/db';
import { eq } from 'drizzle-orm';
import { ApiError } from './errors';
import { memo, remember } from './tx-cache';

type Location = typeof inventoryLocations.$inferSelect;

/** Remember a location under its id and code for the rest of the transaction (after a lookup or an insert). */
export function rememberLocation(tx: object, l: Location) {
  remember(tx, `location:${l.id}`, l);
  remember(tx, `location-code:${l.code}`, l);
  return l;
}

/** Stock locations, looked up once per transaction (Step 2: each repeat would be a Neon round trip). */
export function locationByCode(tx: Pick<Database, 'select'>, code: string): Promise<Location> {
  return memo(tx, `location-code:${code}`, async () => {
    const [row] = await tx.select().from(inventoryLocations).where(eq(inventoryLocations.code, code));
    if (!row) throw new ApiError(500, 'INTERNAL_ERROR', { missingLocation: code });
    remember(tx, `location:${row.id}`, row);
    return row;
  });
}

/** A stock location by id, looked up once per transaction (Step 2). */
export function locationById(tx: Pick<Database, 'select'>, id: string): Promise<Location> {
  return memo(tx, `location:${id}`, async () => {
    const [row] = await tx.select().from(inventoryLocations).where(eq(inventoryLocations.id, id));
    if (!row) throw new ApiError(500, 'INTERNAL_ERROR', { missingLocationId: id });
    remember(tx, `location-code:${row.code}`, row);
    return row;
  });
}

/** A product by id, once per transaction (null when it does not exist). */
export function productById(tx: Pick<Database, 'select'>, id: string) {
  return memo(tx, `product:${id}`, async () => (await tx.select().from(products).where(eq(products.id, id)))[0] ?? null);
}
