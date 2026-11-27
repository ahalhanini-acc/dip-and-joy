import type { Database } from '@dj/db';
import { approvalRequests } from '@dj/db';
import { hasPermission } from '@dj/shared';
import { eq } from 'drizzle-orm';
import type { Context } from 'hono';
import type { AppEnv } from '../env';
import { audit } from './audit';
import { ApiError, forbidden, notFound } from './errors';

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
export type Approval = typeof approvalRequests.$inferSelect;
type Executor = (c: Context<AppEnv>, tx: Tx, approval: Approval) => Promise<void>;

const EXECUTORS = new Map<string, Executor>();

/** Modules register what happens when an approval of their type is GRANTED (runs in the same transaction). */
export function registerApprovalExecutor(requestType: string, fn: Executor) {
  EXECUTORS.set(requestType, fn);
}

export async function createApproval(c: Context<AppEnv>, tx: Tx, v: { requestType: string; entityType: string; entityId?: string | null; requiredPermission: Approval['requiredPermission']; reason: string; payload?: unknown }) {
  const [a] = await tx.insert(approvalRequests).values({ requestType: v.requestType, entityType: v.entityType, entityId: v.entityId ?? null, requiredPermission: v.requiredPermission, reason: v.reason, payload: v.payload ?? null, requestedBy: c.get('auth').user.id }).returning();
  await audit(c, { action: 'approval.requested', entityType: 'approval', entityId: a!.id, summary: v.reason, metadata: { requestType: v.requestType, requiredPermission: v.requiredPermission } }, tx);
  return a!;
}

/** Approve/reject: requires the approval's own permission key; never by the requester (also a DB check). */
export async function decideApproval(c: Context<AppEnv>, tx: Tx, id: string, decision: 'approve' | 'reject', notes?: string) {
  const actor = c.get('auth').actor;
  const [a] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, id)).for('update');
  if (!a) throw notFound();
  if (!hasPermission(actor, a.requiredPermission)) throw forbidden('FORBIDDEN', { permission: a.requiredPermission });
  if (a.requestedBy === actor.userId) throw forbidden('SELF_APPROVAL_FORBIDDEN');
  if (a.status !== 'pending') throw new ApiError(409, 'QUOTATION_NOT_ACTIONABLE', { status: a.status });
  const [updated] = await tx.update(approvalRequests).set({ status: decision === 'approve' ? 'approved' : 'rejected', decidedBy: actor.userId, decidedAt: new Date(), decisionNotes: notes ?? null }).where(eq(approvalRequests.id, id)).returning();
  if (decision === 'approve') await EXECUTORS.get(a.requestType)?.(c, tx, updated!);
  await audit(c, { action: decision === 'approve' ? 'approval.approved' : 'approval.rejected', entityType: 'approval', entityId: id, summary: notes, metadata: { requestType: a.requestType, entityType: a.entityType, entityId: a.entityId } }, tx);
}
