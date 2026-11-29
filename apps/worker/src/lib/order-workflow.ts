import type { Database } from '@dj/db';
import { eventMaterialIssues, orderCarts, orderStatusHistory, orders, resourceReservations, stockReservations } from '@dj/db';
import { type ErrorCode, type OperationalStatus, type TransitionRequirement, findTransition, hasPermission } from '@dj/shared';
import { and, count, eq, inArray } from 'drizzle-orm';
import type { Context } from 'hono';
import type { AppEnv } from '../env';
import { audit } from './audit';
import { ApiError, forbidden, notFound } from './errors';
import { releaseOrderReservations } from './reservations';

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
type Order = typeof orders.$inferSelect;
type Check = (tx: Tx, order: Order) => Promise<boolean>;

/**
 * Prerequisite checks per transition requirement. A requirement without a registered check BLOCKS the
 * transition with PREREQUISITE_MISSING — modules register their checks as they are built (Phases 3–7).
 */
export const PREREQUISITE_CHECKS: Partial<Record<TransitionRequirement, Check>> = {
  reservations_confirmed: async (tx, order) => {
    const carts = await tx.select({ id: orderCarts.id, unit: orderCarts.cartUnitId }).from(orderCarts).where(eq(orderCarts.orderId, order.id));
    if (!carts.length || carts.some((c) => !c.unit)) return false;
    const confirmed = await tx
      .select({ id: resourceReservations.orderCartId })
      .from(resourceReservations)
      .where(and(eq(resourceReservations.orderId, order.id), eq(resourceReservations.status, 'confirmed'), inArray(resourceReservations.orderCartId, carts.map((c) => c.id))));
    return carts.every((c) => confirmed.some((r) => r.id === c.id));
  },
  no_issued_materials_outstanding: async (tx, order) => {
    const [{ n }] = (await tx.select({ n: count() }).from(eventMaterialIssues).where(eq(eventMaterialIssues.orderId, order.id))) as [{ n: number }];
    return n === 0;
  },
};

export function registerPrerequisite(req: TransitionRequirement, check: Check) {
  PREREQUISITE_CHECKS[req] = check;
}

type Guard = (tx: Tx, order: Order, actorId: string | null) => Promise<ErrorCode | null>;
type Hook = (tx: Tx, order: Order, actorId: string | null) => Promise<void>;
const GUARDS: Partial<Record<OperationalStatus, Guard>> = {};
const HOOKS: Partial<Record<OperationalStatus, Hook[]>> = {};

/** Extra checks that depend on WHO is acting (e.g. approver must differ from reconciler). */
export function registerTransitionGuard(to: OperationalStatus, guard: Guard) {
  GUARDS[to] = guard;
}
/** Side effects applied in the same transaction when an order enters a status. */
export function registerTransitionHook(to: OperationalStatus, hook: Hook) {
  (HOOKS[to] ??= []).push(hook);
}
/** Hooks registered for a status (exposed for tests and diagnostics). */
export const transitionHooksFor = (to: OperationalStatus): readonly Hook[] => HOOKS[to] ?? [];

export async function lockOrder(tx: Tx, orderId: string): Promise<Order> {
  const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
  if (!o) throw notFound();
  return o;
}

/**
 * The ONLY way an order's operational status changes. Locks the row, validates the transition, the caller's
 * permission and prerequisites, writes history + audit, applies side effects (cancel → release reservations).
 */
export async function transitionOrder(
  c: Context<AppEnv>,
  tx: Tx,
  orderId: string,
  to: OperationalStatus,
  opts: { reason?: string; notes?: string; system?: boolean; /** the row this transaction already locked and has not changed */ locked?: Order } = {},
): Promise<Order> {
  const order = opts.locked && opts.locked.id === orderId ? opts.locked : await lockOrder(tx, orderId);
  const t = findTransition(order.operationalStatus, to);
  if (!t) throw new ApiError(409, 'INVALID_TRANSITION', { from: order.operationalStatus, to });
  if (t.systemOnly && !opts.system) throw new ApiError(409, 'INVALID_TRANSITION', { from: order.operationalStatus, to, systemOnly: true });
  // System transitions (e.g. customer acceptance via the public link) have no signed-in actor.
  const actor = (c.get('auth') as AppEnv['Variables']['auth'] | undefined)?.actor ?? null;
  if (!opts.system && (!actor || !hasPermission(actor, t.permission))) throw forbidden('FORBIDDEN', { permission: t.permission });
  if (t.reasonRequired && !(opts.reason && opts.reason.trim().length >= 3)) throw new ApiError(400, 'REASON_REQUIRED');
  for (const req of t.requires ?? []) {
    const check = PREREQUISITE_CHECKS[req];
    if (!check || !(await check(tx, order))) throw new ApiError(409, 'PREREQUISITE_MISSING', { requirement: req, implemented: !!check });
  }
  const guard = GUARDS[to];
  if (guard && !opts.system) {
    const code = await guard(tx, order, actor?.userId ?? null);
    if (code) throw new ApiError(409, code);
  }
  const now = new Date();
  const [updated] = await tx
    .update(orders)
    .set({
      operationalStatus: to,
      rowVersion: order.rowVersion + 1,
      ...(to === 'cancelled' ? { cancelledAt: now, cancelReason: opts.reason ?? null } : {}),
      ...(to === 'operationally_closed' ? { operationallyClosedAt: now } : {}),
    })
    .where(eq(orders.id, order.id))
    .returning();
  await tx.insert(orderStatusHistory).values({ orderId: order.id, kind: 'operational', fromStatus: order.operationalStatus, toStatus: to, changedBy: actor?.userId ?? null, notes: opts.notes ?? null, reason: opts.reason ?? null });
  if (to === 'cancelled') {
    await releaseOrderReservations(tx, order.id, actor?.userId ?? null, `order cancelled: ${opts.reason ?? ''}`.trim());
    await tx.update(stockReservations).set({ status: 'released', updatedAt: now }).where(and(eq(stockReservations.orderId, order.id), eq(stockReservations.status, 'active')));
  }
  for (const hook of HOOKS[to] ?? []) await hook(tx, updated!, actor?.userId ?? null);
  await audit(c, { action: 'order.transition', entityType: 'order', entityId: order.id, summary: opts.reason, before: { status: order.operationalStatus }, after: { status: to }, metadata: { reference: order.reference } }, tx);
  return updated!;
}
