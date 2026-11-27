import type { Database } from '@dj/db';
import { cartTypes, events, orderCarts, orders, resourceReservations, transportationZones } from '@dj/db';
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { getSettings } from './settings';

type Tx = Pick<Database, 'select' | 'update' | 'insert'>;

/** Flip expired temporary holds so they stop blocking availability (also run by the scheduled job later). */
export async function expireHolds(tx: Tx, now = new Date()) {
  await tx
    .update(resourceReservations)
    .set({ status: 'expired', updatedAt: now, releaseReason: 'hold expired' })
    .where(and(eq(resourceReservations.status, 'hold'), lt(resourceReservations.holdExpiresAt, now)));
}

/**
 * The time a cart unit is blocked for an order cart: setup (cart type) + travel (zone or default) + extra buffer
 * before service; cleanup + travel + extra buffer after. Planned setup/return times win when they are wider.
 */
export async function blockedWindow(tx: Tx, orderCartId: string): Promise<{ startsAt: Date; endsAt: Date }> {
  const [row] = await tx
    .select({ oc: orderCarts, ct: cartTypes, ev: events, zone: transportationZones })
    .from(orderCarts)
    .innerJoin(cartTypes, eq(cartTypes.id, orderCarts.cartTypeId))
    .innerJoin(orders, eq(orders.id, orderCarts.orderId))
    .innerJoin(events, eq(events.orderId, orders.id))
    .leftJoin(transportationZones, eq(transportationZones.id, orders.transportationZoneId))
    .where(eq(orderCarts.id, orderCartId));
  if (!row) throw new Error('order cart not found');
  const settings = await getSettings(tx as Database);
  const travel = row.zone?.estimatedTravelMinutes ?? settings['booking.default_travel_minutes'];
  const extra = settings['booking.extra_buffer_minutes'];
  const min = (m: number) => m * 60_000;
  let startsAt = new Date(row.ev.plannedServiceStartAt.getTime() - min(row.ct.setupMinutes + travel + extra));
  let endsAt = new Date(row.ev.plannedServiceEndAt.getTime() + min(Math.round(Number(row.oc.extraHours) * 60) + row.ct.cleanupMinutes + travel + extra));
  if (row.ev.plannedSetupStartAt && row.ev.plannedSetupStartAt.getTime() - min(travel) < startsAt.getTime()) startsAt = new Date(row.ev.plannedSetupStartAt.getTime() - min(travel));
  if (row.ev.plannedReturnAt && row.ev.plannedReturnAt > endsAt) endsAt = row.ev.plannedReturnAt;
  return { startsAt, endsAt };
}

/** Release every active reservation of an order (cancellation, unit removal). */
export async function releaseOrderReservations(tx: Tx, orderId: string, actorId: string | null, reason: string, onlyOrderCartIds?: string[]) {
  const conds = [eq(resourceReservations.orderId, orderId), inArray(resourceReservations.status, ['hold', 'confirmed'])];
  if (onlyOrderCartIds?.length) conds.push(inArray(resourceReservations.orderCartId, onlyOrderCartIds));
  return tx
    .update(resourceReservations)
    .set({ status: 'cancelled', releasedAt: new Date(), releasedBy: actorId, releaseReason: reason, updatedAt: new Date() })
    .where(and(...conds))
    .returning({ id: resourceReservations.id });
}

export const ACTIVE_RESERVATION = sql`${resourceReservations.status} IN ('hold', 'confirmed')`;
