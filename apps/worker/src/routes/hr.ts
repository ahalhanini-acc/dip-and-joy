import type { Database } from '@dj/db';
import {
  attachments,
  attendanceRecords,
  employeeAdvances,
  employeeCompensationItems,
  employeeDocuments,
  employeePayments,
  employees,
  eventAssignments,
  events,
  leaveRequests,
  orderCarts,
  orders,
  payrollLines,
  payrollRuns,
  paymentMethods,
  resourceReservations,
  users,
} from '@dj/db';
import {
  advanceSchema,
  assignmentSchema,
  attendanceSchema,
  businessDate,
  compensationItemSchema,
  decisionSchema,
  documentUploadSchema,
  employeeInputSchema,
  employeeUpdateSchema,
  hasPermission,
  leaveRequestSchema,
  MAX_DOCUMENT_BYTES,
  parseMoney,
  payrollPaySchema,
  payrollRunSchema,
  reasonSchema,
  toDecimalString,
  type Fils,
} from '@dj/shared';
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, notInArray, sql } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import type { AppEnv } from '../env';
import { audit } from '../lib/audit';
import { ApiError, forbidden, notFound, parseJson, uuidParam } from '../lib/errors';
import { decodeBase64, signLink, sniffMatches, verifyLink } from '../lib/files';
import { once } from '../lib/idempotency';
import { cashAccountFor, postJournal } from '../lib/posting';
import { AUTHENTICATED, perm, route } from '../lib/registry';
import { blockedWindow } from '../lib/reservations';
import { nextNumber } from '../lib/sequences';
import type { Tx } from '../lib/stock';

const s = toDecimalString;
const m = parseMoney;
type Employee = typeof employees.$inferSelect;

function employeeDto(c: Context<AppEnv>, e: Employee) {
  const comp = hasPermission(c.get('auth').actor, 'employees.view_compensation');
  return { ...e, baseSalary: comp ? e.baseSalary : null, hourlyRate: comp ? e.hourlyRate : null, perEventRate: comp ? e.perEventRate : null, compensationHidden: !comp };
}

export async function myEmployee(db: Pick<Database, 'select'>, userId: string) {
  const [e] = await db.select().from(employees).where(and(eq(employees.userId, userId), isNull(employees.deletedAt)));
  return e ?? null;
}

/** Window an order blocks a person/vehicle: the union of its carts' blocked windows (fallback: planned service time). */
export async function orderWindow(tx: Tx, orderId: string) {
  const carts = await tx.select({ id: orderCarts.id }).from(orderCarts).where(eq(orderCarts.orderId, orderId));
  let startsAt: Date | null = null;
  let endsAt: Date | null = null;
  for (const oc of carts) {
    const w = await blockedWindow(tx, oc.id);
    if (!startsAt || w.startsAt < startsAt) startsAt = w.startsAt;
    if (!endsAt || w.endsAt > endsAt) endsAt = w.endsAt;
  }
  if (!startsAt || !endsAt) {
    const [ev] = await tx.select().from(events).where(eq(events.orderId, orderId));
    if (!ev) throw notFound();
    return { startsAt: ev.plannedServiceStartAt, endsAt: ev.plannedServiceEndAt, eventDate: ev.eventDate };
  }
  const [ev] = await tx.select({ d: events.eventDate }).from(events).where(eq(events.orderId, orderId));
  return { startsAt, endsAt, eventDate: ev!.d };
}

/** Reserve a person for an order window (DB exclusion constraint blocks overlaps → RESOURCE_CONFLICT). */
export async function reserveEmployee(tx: Tx, employeeId: string, orderId: string, actorId: string) {
  const [existing] = await tx.select().from(resourceReservations).where(and(eq(resourceReservations.resourceType, 'employee'), eq(resourceReservations.resourceId, employeeId), eq(resourceReservations.orderId, orderId), inArray(resourceReservations.status, ['hold', 'confirmed'])));
  if (existing) return existing;
  const [emp] = await tx.select().from(employees).where(eq(employees.id, employeeId));
  if (!emp || emp.deletedAt || emp.employmentStatus === 'terminated' || emp.employmentStatus === 'suspended') throw new ApiError(409, 'EMPLOYEE_INACTIVE');
  const w = await orderWindow(tx, orderId);
  const leave = await tx.select({ id: leaveRequests.id }).from(leaveRequests).where(and(eq(leaveRequests.employeeId, employeeId), eq(leaveRequests.status, 'approved'), lte(leaveRequests.startDate, businessDate(w.endsAt)), gte(leaveRequests.endDate, businessDate(w.startsAt))));
  if (leave.length) throw new ApiError(409, 'LEAVE_CONFLICT', { employeeId });
  const [r] = await tx.insert(resourceReservations).values({ resourceType: 'employee', resourceId: employeeId, orderId, purpose: 'event', status: 'confirmed', startsAt: w.startsAt, endsAt: w.endsAt, createdBy: actorId }).returning();
  return r!;
}

const hoursBetween = (a: Date, b: Date) => (b.getTime() - a.getTime()) / 3_600_000;

export function registerHrRoutes(app: Hono<AppEnv>) {
  // ───────────── Employees (compensation is confidential) ─────────────
  route(app, 'GET', '/api/employees', perm('employees.view'), async (c) => {
    const rows = await c.get('db').select({ e: employees, email: users.email }).from(employees).leftJoin(users, eq(users.id, employees.userId)).where(isNull(employees.deletedAt)).orderBy(asc(employees.code));
    return c.json({ items: rows.map((r) => ({ ...employeeDto(c, r.e), userEmail: r.email })) });
  });
  route(app, 'GET', '/api/employees/:id', perm('employees.view'), async (c) => {
    const id = uuidParam(c, 'id');
    const db = c.get('db');
    const [e] = await db.select().from(employees).where(eq(employees.id, id));
    if (!e) throw notFound();
    const actor = c.get('auth').actor;
    const items = hasPermission(actor, 'employees.view_compensation') ? await db.select().from(employeeCompensationItems).where(eq(employeeCompensationItems.employeeId, id)).orderBy(asc(employeeCompensationItems.createdAt)) : [];
    const docs = hasPermission(actor, 'employees.documents.view') ? await db.select({ d: employeeDocuments, a: attachments }).from(employeeDocuments).innerJoin(attachments, eq(attachments.id, employeeDocuments.attachmentId)).where(and(eq(employeeDocuments.employeeId, id), isNull(employeeDocuments.deletedAt))).orderBy(desc(employeeDocuments.createdAt)) : [];
    const advances = hasPermission(actor, 'payroll.view') ? await db.select().from(employeeAdvances).where(eq(employeeAdvances.employeeId, id)).orderBy(desc(employeeAdvances.createdAt)) : [];
    const leave = await db.select().from(leaveRequests).where(eq(leaveRequests.employeeId, id)).orderBy(desc(leaveRequests.startDate)).limit(50);
    return c.json({ employee: employeeDto(c, e), compensationItems: items, documents: docs.map((x) => ({ id: x.d.id, documentType: x.d.documentType, expiresOn: x.d.expiresOn, filename: x.a.originalFilename, mimeType: x.a.mimeType, sizeBytes: x.a.sizeBytes, createdAt: x.d.createdAt })), advances, leave });
  });
  const compFields = ['baseSalary', 'hourlyRate', 'perEventRate'] as const;
  const guardComp = (c: Context<AppEnv>, input: Record<string, unknown>) => {
    if (compFields.some((k) => input[k] !== undefined) && !hasPermission(c.get('auth').actor, 'employees.compensation.manage')) throw forbidden('FORBIDDEN', { permission: 'employees.compensation.manage' });
  };
  route(app, 'POST', '/api/employees', perm('employees.manage'), async (c) => {
    const input = await parseJson(c, employeeInputSchema);
    guardComp(c, input);
    const [e] = await c.get('db').insert(employees).values({ ...input, userId: input.userId ?? null, email: input.email || null }).returning();
    await audit(c, { action: 'employee.created', entityType: 'employee', entityId: e!.id, metadata: { code: input.code, compensationType: input.compensationType } });
    return c.json({ employee: employeeDto(c, e!) }, 201);
  });
  route(app, 'PATCH', '/api/employees/:id', perm('employees.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const { reason, ...input } = await parseJson(c, employeeUpdateSchema);
    guardComp(c, input);
    const e = await c.get('db').transaction(async (tx) => {
      const [before] = await tx.select().from(employees).where(eq(employees.id, id)).for('update');
      if (!before) throw notFound();
      if (input.employmentStatus && input.employmentStatus !== before.employmentStatus && (!reason || reason.length < 3)) throw new ApiError(400, 'REASON_REQUIRED');
      const [u] = await tx.update(employees).set({ ...input, ...(input.email !== undefined ? { email: input.email || null } : {}), updatedAt: new Date() }).where(eq(employees.id, id)).returning();
      // Never log salary values — only which fields changed.
      await audit(c, { action: 'employee.updated', entityType: 'employee', entityId: id, summary: reason, metadata: { fields: Object.keys(input), status: input.employmentStatus ?? undefined } }, tx);
      return u!;
    });
    return c.json({ employee: employeeDto(c, e) });
  });
  route(app, 'POST', '/api/employees/:id/compensation-items', perm('employees.compensation.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, compensationItemSchema);
    const [row] = await c.get('db').insert(employeeCompensationItems).values({ ...input, employeeId: id }).returning();
    await audit(c, { action: 'employee.compensation_item_added', entityType: 'employee', entityId: id, metadata: { kind: input.kind, name: input.name } });
    return c.json({ item: row }, 201);
  });
  route(app, 'POST', '/api/compensation-items/:id/deactivate', perm('employees.compensation.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const [row] = await c.get('db').update(employeeCompensationItems).set({ isActive: false, updatedAt: new Date() }).where(eq(employeeCompensationItems.id, id)).returning();
    if (!row) throw notFound();
    await audit(c, { action: 'employee.compensation_item_removed', entityType: 'employee', entityId: row.employeeId, metadata: { name: row.name } });
    return c.json({ item: row });
  });

  // ───────────── Sensitive documents (private bucket, signed short-lived links) ─────────────
  route(app, 'POST', '/api/employees/:id/documents', perm('employees.documents.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const files = c.get('files');
    if (!files) throw new ApiError(503, 'FILE_STORAGE_UNAVAILABLE');
    const input = await parseJson(c, documentUploadSchema);
    const bytes = decodeBase64(input.contentBase64);
    if (bytes.byteLength > MAX_DOCUMENT_BYTES) throw new ApiError(413, 'FILE_TOO_LARGE', { max: MAX_DOCUMENT_BYTES });
    if (!sniffMatches(bytes, input.mimeType)) throw new ApiError(400, 'FILE_TYPE_NOT_ALLOWED');
    const sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
    const objectKey = `employees/${id}/${crypto.randomUUID()}`;
    const [emp] = await c.get('db').select({ id: employees.id }).from(employees).where(eq(employees.id, id));
    if (!emp) throw notFound();
    await files.store.put(objectKey, bytes, input.mimeType);
    const doc = await c.get('db').transaction(async (tx) => {
      const [a] = await tx.insert(attachments).values({ bucket: 'sensitive', objectKey, originalFilename: input.filename, mimeType: input.mimeType, sizeBytes: bytes.byteLength, sha256: sha, entityType: 'employee', entityId: id, uploadedBy: c.get('auth').user.id }).returning();
      const [d] = await tx.insert(employeeDocuments).values({ employeeId: id, attachmentId: a!.id, documentType: input.documentType, expiresOn: input.expiresOn ?? null }).returning();
      await audit(c, { action: 'employee.document_uploaded', entityType: 'employee', entityId: id, metadata: { documentType: input.documentType, sizeBytes: bytes.byteLength } }, tx);
      return d!;
    });
    return c.json({ document: doc }, 201);
  });
  route(app, 'POST', '/api/employee-documents/:id/link', perm('employees.documents.view'), async (c) => {
    const id = uuidParam(c, 'id');
    const files = c.get('files');
    if (!files) throw new ApiError(503, 'FILE_STORAGE_UNAVAILABLE');
    const [d] = await c.get('db').select().from(employeeDocuments).where(and(eq(employeeDocuments.id, id), isNull(employeeDocuments.deletedAt)));
    if (!d) throw notFound();
    const link = await signLink(files.signingKey, d.attachmentId, c.get('auth').user.id);
    await audit(c, { action: 'employee.document_link', entityType: 'employee', entityId: d.employeeId, metadata: { documentId: id } });
    return c.json({ url: `/api/files/${link.token}`, expiresAt: link.expiresAt });
  });
  route(app, 'GET', '/api/files/:token', AUTHENTICATED, async (c) => {
    const files = c.get('files');
    if (!files) throw new ApiError(503, 'FILE_STORAGE_UNAVAILABLE');
    const attachmentId = await verifyLink(files.signingKey, c.req.param('token') ?? '', c.get('auth').user.id);
    const [a] = await c.get('db').select().from(attachments).where(and(eq(attachments.id, attachmentId), isNull(attachments.deletedAt)));
    if (!a) throw notFound();
    // Permission re-checked at download time (a link never outlives a revoked permission).
    if (a.entityType === 'employee' && !hasPermission(c.get('auth').actor, 'employees.documents.view')) throw forbidden();
    const obj = await files.store.get(a.objectKey);
    if (!obj) throw notFound();
    await audit(c, { action: 'file.downloaded', entityType: a.entityType ?? 'attachment', entityId: a.entityId, metadata: { attachmentId } });
    return new Response(obj.body as BodyInit, { headers: { 'Content-Type': a.mimeType, 'Content-Disposition': `attachment; filename="${encodeURIComponent(a.originalFilename)}"`, 'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff' } });
  });
  route(app, 'POST', '/api/employee-documents/:id/delete', perm('employees.documents.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const { reason } = await parseJson(c, reasonSchema);
    await c.get('db').transaction(async (tx) => {
      const [d] = await tx.select().from(employeeDocuments).where(eq(employeeDocuments.id, id)).for('update');
      if (!d || d.deletedAt) throw notFound();
      // Soft delete only (Section 0.4): the object stays in the private bucket.
      await tx.update(employeeDocuments).set({ deletedAt: new Date() }).where(eq(employeeDocuments.id, id));
      await tx.update(attachments).set({ deletedAt: new Date(), deletedBy: c.get('auth').user.id }).where(eq(attachments.id, d.attachmentId));
      await audit(c, { action: 'employee.document_deleted', entityType: 'employee', entityId: d.employeeId, summary: reason, metadata: { documentId: id } }, tx);
    });
    return c.json({ ok: true });
  });

  // ───────────── Attendance ─────────────
  route(app, 'GET', '/api/attendance', perm('attendance.view'), async (c) => {
    const from = c.req.query('from') ?? businessDate(new Date(Date.now() - 14 * 86_400_000));
    const to = c.req.query('to') ?? businessDate(new Date());
    const rows = await c.get('db').select({ a: attendanceRecords, name: employees.fullName, code: employees.code }).from(attendanceRecords).innerJoin(employees, eq(employees.id, attendanceRecords.employeeId)).where(and(gte(attendanceRecords.workDate, from), lte(attendanceRecords.workDate, to))).orderBy(desc(attendanceRecords.workDate), asc(employees.code)).limit(500);
    return c.json({ items: rows.map((r) => ({ ...r.a, employeeName: r.name, employeeCode: r.code, hours: r.a.checkInAt && r.a.checkOutAt ? hoursBetween(r.a.checkInAt, r.a.checkOutAt).toFixed(2) : null })) });
  });
  route(app, 'POST', '/api/attendance', perm('attendance.manage'), async (c) => {
    const input = await parseJson(c, attendanceSchema);
    const [row] = await c.get('db').insert(attendanceRecords).values({ employeeId: input.employeeId, workDate: input.workDate, checkInAt: input.checkInAt ? new Date(input.checkInAt) : null, checkOutAt: input.checkOutAt ? new Date(input.checkOutAt) : null, notes: input.notes ?? null, source: 'manual', recordedBy: c.get('auth').user.id }).returning();
    await audit(c, { action: 'attendance.recorded', entityType: 'employee', entityId: input.employeeId, metadata: { workDate: input.workDate } });
    return c.json({ item: row }, 201);
  });
  for (const kind of ['check-in', 'check-out'] as const) {
    route(app, 'POST', `/api/me/attendance/${kind}`, perm('attendance.record_own'), async (c) => {
      const db = c.get('db');
      const me = await myEmployee(db, c.get('auth').user.id);
      if (!me) throw new ApiError(409, 'NO_EMPLOYEE_PROFILE');
      const today = businessDate(new Date());
      const row = await db.transaction(async (tx) => {
        const [open] = await tx.select().from(attendanceRecords).where(and(eq(attendanceRecords.employeeId, me.id), eq(attendanceRecords.workDate, today), isNull(attendanceRecords.checkOutAt))).for('update');
        if (kind === 'check-in') {
          if (open) throw new ApiError(409, 'ALREADY_CHECKED_IN');
          const [r] = await tx.insert(attendanceRecords).values({ employeeId: me.id, workDate: today, checkInAt: new Date(), source: 'self', recordedBy: c.get('auth').user.id }).returning();
          return r!;
        }
        if (!open || !open.checkInAt) throw new ApiError(409, 'NOT_CHECKED_IN');
        const [r] = await tx.update(attendanceRecords).set({ checkOutAt: new Date(), updatedAt: new Date() }).where(eq(attendanceRecords.id, open.id)).returning();
        return r!;
      });
      await audit(c, { action: `attendance.${kind === 'check-in' ? 'check_in' : 'check_out'}`, entityType: 'employee', entityId: me.id });
      return c.json({ item: row });
    });
  }

  // ───────────── Leave ─────────────
  route(app, 'GET', '/api/leave-requests', perm('leave.request'), async (c) => {
    const db = c.get('db');
    const canAll = hasPermission(c.get('auth').actor, 'leave.approve') || hasPermission(c.get('auth').actor, 'employees.view');
    const me = await myEmployee(db, c.get('auth').user.id);
    if (!canAll && !me) return c.json({ items: [] });
    const rows = await db.select({ l: leaveRequests, name: employees.fullName }).from(leaveRequests).innerJoin(employees, eq(employees.id, leaveRequests.employeeId)).where(canAll ? undefined : eq(leaveRequests.employeeId, me!.id)).orderBy(desc(leaveRequests.createdAt)).limit(200);
    return c.json({ items: rows.map((r) => ({ ...r.l, employeeName: r.name })) });
  });
  route(app, 'POST', '/api/leave-requests', perm('leave.request'), async (c) => {
    const input = await parseJson(c, leaveRequestSchema);
    if (input.endDate < input.startDate) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'endDate', code: 'before_start' }]);
    const db = c.get('db');
    let employeeId = input.employeeId;
    const me = await myEmployee(db, c.get('auth').user.id);
    if (!employeeId || employeeId !== me?.id) {
      // Requesting for someone else needs HR authority.
      if (employeeId && !hasPermission(c.get('auth').actor, 'employees.manage')) throw forbidden('FORBIDDEN', { permission: 'employees.manage' });
      if (!employeeId) {
        if (!me) throw new ApiError(409, 'NO_EMPLOYEE_PROFILE');
        employeeId = me.id;
      }
    }
    const [row] = await db.insert(leaveRequests).values({ employeeId, leaveType: input.leaveType, startDate: input.startDate, endDate: input.endDate, reason: input.reason ?? null }).returning();
    await audit(c, { action: 'leave.requested', entityType: 'employee', entityId: employeeId, metadata: { from: input.startDate, to: input.endDate, type: input.leaveType } });
    return c.json({ item: row }, 201);
  });
  route(app, 'POST', '/api/leave-requests/:id/decide', perm('leave.approve'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, decisionSchema);
    const row = await c.get('db').transaction(async (tx) => {
      const [l] = await tx.select().from(leaveRequests).where(eq(leaveRequests.id, id)).for('update');
      if (!l) throw notFound();
      if (l.status !== 'pending') throw new ApiError(409, 'DOCUMENT_NOT_EDITABLE', { status: l.status });
      const me = await myEmployee(tx, c.get('auth').user.id);
      if (me && me.id === l.employeeId) throw forbidden('SELF_APPROVAL_FORBIDDEN');
      if (input.decision === 'approve') {
        // An approved leave must not silently leave an event without its assigned staff.
        const clash = await tx.select({ ref: orders.reference }).from(resourceReservations).innerJoin(orders, eq(orders.id, resourceReservations.orderId)).where(and(eq(resourceReservations.resourceType, 'employee'), eq(resourceReservations.resourceId, l.employeeId), inArray(resourceReservations.status, ['hold', 'confirmed']), sql`${resourceReservations.startsAt} < (${l.endDate}::date + 1)`, sql`${resourceReservations.endsAt} > ${l.startDate}::date`));
        if (clash.length) throw new ApiError(409, 'LEAVE_CONFLICT', { orders: clash.map((x) => x.ref) });
      }
      const [u] = await tx.update(leaveRequests).set({ status: input.decision === 'approve' ? 'approved' : 'rejected', decidedBy: c.get('auth').user.id, decidedAt: new Date() }).where(eq(leaveRequests.id, id)).returning();
      await audit(c, { action: `leave.${input.decision === 'approve' ? 'approved' : 'rejected'}`, entityType: 'employee', entityId: l.employeeId, summary: input.notes }, tx);
      return u!;
    });
    return c.json({ item: row });
  });

  // ───────────── Event staff assignments ─────────────
  route(app, 'GET', '/api/orders/:id/assignments', perm('assignments.view'), async (c) => {
    const orderId = uuidParam(c, 'id');
    const showCost = hasPermission(c.get('auth').actor, 'employees.view_compensation');
    const rows = await c.get('db').select({ a: eventAssignments, name: employees.fullName, code: employees.code }).from(eventAssignments).innerJoin(employees, eq(employees.id, eventAssignments.employeeId)).where(and(eq(eventAssignments.orderId, orderId), isNull(eventAssignments.cancelledAt))).orderBy(asc(employees.code));
    return c.json({ items: rows.map((r) => ({ ...r.a, laborCost: showCost ? r.a.laborCost : null, employeeName: r.name, employeeCode: r.code })) });
  });
  route(app, 'POST', '/api/orders/:id/assignments', perm('assignments.manage'), async (c) => {
    const orderId = uuidParam(c, 'id');
    const input = await parseJson(c, assignmentSchema);
    if (input.laborCost !== undefined && input.laborCost !== null && !hasPermission(c.get('auth').actor, 'employees.compensation.manage')) throw forbidden('FORBIDDEN', { permission: 'employees.compensation.manage' });
    const row = await c.get('db').transaction(async (tx) => {
      const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
      if (!o) throw notFound();
      if (['cancelled', 'operationally_closed'].includes(o.operationalStatus)) throw new ApiError(409, 'STAGE_NOT_ALLOWED', { status: o.operationalStatus });
      const r = await reserveEmployee(tx, input.employeeId, orderId, c.get('auth').user.id);
      const [a] = await tx.insert(eventAssignments).values({ orderId, employeeId: input.employeeId, assignmentRole: input.assignmentRole, reservationId: r.id, laborCost: input.laborCost ?? null, createdBy: c.get('auth').user.id }).returning();
      await audit(c, { action: 'assignment.created', entityType: 'order', entityId: orderId, metadata: { employeeId: input.employeeId, role: input.assignmentRole } }, tx);
      return a!;
    });
    return c.json({ item: row }, 201);
  });
  route(app, 'POST', '/api/assignments/:id/cancel', perm('assignments.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const { reason } = await parseJson(c, reasonSchema);
    await c.get('db').transaction(async (tx) => {
      const [a] = await tx.select().from(eventAssignments).where(eq(eventAssignments.id, id)).for('update');
      if (!a || a.cancelledAt) throw notFound();
      await tx.update(eventAssignments).set({ cancelledAt: new Date() }).where(eq(eventAssignments.id, id));
      if (a.reservationId) await tx.update(resourceReservations).set({ status: 'cancelled', releasedAt: new Date(), releasedBy: c.get('auth').user.id, releaseReason: reason, updatedAt: new Date() }).where(and(eq(resourceReservations.id, a.reservationId), inArray(resourceReservations.status, ['hold', 'confirmed'])));
      await audit(c, { action: 'assignment.cancelled', entityType: 'order', entityId: a.orderId, summary: reason, metadata: { employeeId: a.employeeId } }, tx);
    });
    return c.json({ ok: true });
  });
  /** "My assignments" for crew members (any authenticated user with an employee profile). */
  route(app, 'GET', '/api/me/assignments', AUTHENTICATED, async (c) => {
    const db = c.get('db');
    const me = await myEmployee(db, c.get('auth').user.id);
    if (!me) return c.json({ items: [] });
    const rows = await db.select({ a: eventAssignments, ref: orders.reference, status: orders.operationalStatus, start: events.plannedServiceStartAt, venue: orders.venueName, city: orders.city }).from(eventAssignments).innerJoin(orders, eq(orders.id, eventAssignments.orderId)).innerJoin(events, eq(events.orderId, orders.id)).where(and(eq(eventAssignments.employeeId, me.id), isNull(eventAssignments.cancelledAt), notInArray(orders.operationalStatus, ['cancelled']))).orderBy(asc(events.plannedServiceStartAt)).limit(100);
    return c.json({ items: rows.map((r) => ({ id: r.a.id, orderId: r.a.orderId, role: r.a.assignmentRole, reference: r.ref, status: r.status, start: r.start, venue: r.venue, city: r.city })) });
  });

  // ───────────── Advances ─────────────
  route(app, 'POST', '/api/employee-advances', perm('payroll.advances.manage'), async (c) => {
    const input = await parseJson(c, advanceSchema);
    const actorId = c.get('auth').user.id;
    const out = await c.get('db').transaction((tx) =>
      once(tx, 'employee_advance', input.idempotencyKey, actorId, { path: c.req.path, body: input }, async () => {
        const [pm] = await tx.select().from(paymentMethods).where(eq(paymentMethods.id, input.paymentMethodId));
        if (!pm?.defaultCashBankAccountId) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'paymentMethodId', code: 'invalid' }]);
        const cb = await cashAccountFor(tx, pm.defaultCashBankAccountId);
        const issuedOn = input.issuedOn ?? businessDate(new Date());
        const [a] = await tx.insert(employeeAdvances).values({ employeeId: input.employeeId, amount: input.amount, issuedOn, notes: input.notes ?? null, createdBy: actorId }).returning();
        await postJournal(tx, { entryDate: issuedOn, description: 'Employee advance', sourceType: 'employee_advance', sourceId: a!.id, idempotencyKey: `employee_advance:${a!.id}`, postedBy: actorId, lines: [{ account: { key: 'employee_advances' }, debit: m(input.amount) }, { account: { id: cb.accountId }, credit: m(input.amount) }] });
        await audit(c, { action: 'payroll.advance_issued', entityType: 'employee', entityId: input.employeeId }, tx);
        return { advanceId: a!.id };
      }),
    );
    return c.json({ ...out.result, replay: out.replay }, out.replay ? 200 : 201);
  });

  // ───────────── Payroll ─────────────
  route(app, 'GET', '/api/payroll-runs', perm('payroll.view'), async (c) => c.json({ items: await c.get('db').select().from(payrollRuns).orderBy(desc(payrollRuns.periodStart)) }));
  route(app, 'GET', '/api/payroll-runs/:id', perm('payroll.view'), async (c) => {
    const id = uuidParam(c, 'id');
    const db = c.get('db');
    const [run] = await db.select().from(payrollRuns).where(eq(payrollRuns.id, id));
    if (!run) throw notFound();
    const lines = await db.select({ l: payrollLines, name: employees.fullName, code: employees.code, type: employees.compensationType }).from(payrollLines).innerJoin(employees, eq(employees.id, payrollLines.employeeId)).where(eq(payrollLines.payrollRunId, id)).orderBy(asc(employees.code));
    const paid = await db.select({ id: employeePayments.id }).from(employeePayments).where(eq(employeePayments.payrollRunId, id));
    return c.json({ run, paid: paid.length > 0, lines: lines.map((x) => ({ ...x.l, employeeName: x.name, employeeCode: x.code, compensationType: x.type })) });
  });
  route(app, 'POST', '/api/payroll-runs', perm('payroll.run'), async (c) => {
    const input = await parseJson(c, payrollRunSchema);
    if (input.periodEnd < input.periodStart || Date.parse(input.periodEnd) - Date.parse(input.periodStart) > 31 * 86_400_000) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'periodEnd', code: 'invalid_period' }]);
    const id = await c.get('db').transaction(async (tx) => {
      // Non-overlapping periods → an event or an hour is never paid twice.
      const overlap = await tx.select({ id: payrollRuns.id }).from(payrollRuns).where(and(ne(payrollRuns.status, 'cancelled'), lte(payrollRuns.periodStart, input.periodEnd), gte(payrollRuns.periodEnd, input.periodStart)));
      if (overlap.length) throw new ApiError(409, 'PAYROLL_PERIOD_OVERLAP');
      const number = await nextNumber(tx, { key: 'payroll_run', prefix: 'PAY', yearly: true });
      const [run] = await tx.insert(payrollRuns).values({ number, periodStart: input.periodStart, periodEnd: input.periodEnd, status: 'calculated', createdBy: c.get('auth').user.id }).returning();
      const emps = await tx.select().from(employees).where(and(isNull(employees.deletedAt), inArray(employees.employmentStatus, ['active', 'on_leave'])));
      for (const e of emps) {
        const items = await tx.select().from(employeeCompensationItems).where(and(eq(employeeCompensationItems.employeeId, e.id), eq(employeeCompensationItems.isActive, true)));
        const allowances = items.filter((i) => i.kind === 'allowance').reduce((a, i) => a + m(i.amount), 0n);
        const deductionsRaw = items.filter((i) => i.kind === 'deduction').reduce((a, i) => a + m(i.amount), 0n);
        // Assignments on events inside the period (non-cancelled orders).
        const asg = await tx.select({ a: eventAssignments }).from(eventAssignments).innerJoin(orders, eq(orders.id, eventAssignments.orderId)).innerJoin(events, eq(events.orderId, orders.id)).where(and(eq(eventAssignments.employeeId, e.id), isNull(eventAssignments.cancelledAt), ne(orders.operationalStatus, 'cancelled'), gte(events.eventDate, input.periodStart), lte(events.eventDate, input.periodEnd)));
        const assignmentLabor = asg.reduce((a, x) => a + (x.a.laborCost ? m(x.a.laborCost) : 0n), 0n);
        let gross: Fils;
        let eventLabor: Fils;
        if (e.compensationType === 'monthly_salary') {
          gross = e.baseSalary ? m(e.baseSalary) : 0n;
          eventLabor = assignmentLabor > gross ? gross : assignmentLabor; // allocation only — part of the same salary, never added on top
        } else if (e.compensationType === 'hourly_wage') {
          const att = await tx.select().from(attendanceRecords).where(and(eq(attendanceRecords.employeeId, e.id), gte(attendanceRecords.workDate, input.periodStart), lte(attendanceRecords.workDate, input.periodEnd)));
          const centiHours = att.reduce((a, r) => a + (r.checkInAt && r.checkOutAt ? BigInt(Math.round(hoursBetween(r.checkInAt, r.checkOutAt) * 100)) : 0n), 0n);
          gross = e.hourlyRate ? (m(e.hourlyRate) * centiHours + 50n) / 100n : 0n;
          eventLabor = assignmentLabor > gross ? gross : assignmentLabor;
        } else {
          gross = asg.reduce((a, x) => a + (x.a.laborCost ? m(x.a.laborCost) : e.perEventRate ? m(e.perEventRate) : 0n), 0n);
          eventLabor = gross;
        }
        if (gross + allowances === 0n) continue;
        const deductions = deductionsRaw > gross + allowances ? gross + allowances : deductionsRaw;
        const open = await tx.select().from(employeeAdvances).where(and(eq(employeeAdvances.employeeId, e.id), eq(employeeAdvances.status, 'open')));
        const openTotal = open.reduce((a, x) => a + m(x.amount) - m(x.repaidAmount), 0n);
        const available = gross + allowances - deductions;
        const recovered = openTotal > available ? available : openTotal;
        await tx.insert(payrollLines).values({ payrollRunId: run!.id, employeeId: e.id, grossPay: s(gross), allowances: s(allowances), deductions: s(deductions), advancesRecovered: s(recovered), netPay: s(available - recovered), eventLaborAllocated: s(eventLabor) });
      }
      await audit(c, { action: 'payroll.calculated', entityType: 'payroll_run', entityId: run!.id, metadata: { number, from: input.periodStart, to: input.periodEnd } }, tx);
      return run!.id;
    });
    return c.json({ id }, 201);
  });
  route(app, 'POST', '/api/payroll-runs/:id/cancel', perm('payroll.run'), async (c) => {
    const id = uuidParam(c, 'id');
    const { reason } = await parseJson(c, reasonSchema);
    await c.get('db').transaction(async (tx) => {
      const [run] = await tx.select().from(payrollRuns).where(eq(payrollRuns.id, id)).for('update');
      if (!run) throw notFound();
      if (!['draft', 'calculated'].includes(run.status)) throw new ApiError(409, 'DOCUMENT_NOT_EDITABLE', { status: run.status });
      await tx.update(payrollRuns).set({ status: 'cancelled' }).where(eq(payrollRuns.id, id));
      await audit(c, { action: 'payroll.cancelled', entityType: 'payroll_run', entityId: id, summary: reason }, tx);
    });
    return c.json({ ok: true });
  });
  /** Approve & post: a different person than the one who calculated it. Event labour is posted against each order. */
  route(app, 'POST', '/api/payroll-runs/:id/post', perm('payroll.post'), async (c) => {
    const id = uuidParam(c, 'id');
    const actorId = c.get('auth').user.id;
    await c.get('db').transaction(async (tx) => {
      const [run] = await tx.select().from(payrollRuns).where(eq(payrollRuns.id, id)).for('update');
      if (!run) throw notFound();
      if (run.status !== 'calculated') throw new ApiError(409, 'DOCUMENT_NOT_EDITABLE', { status: run.status });
      if (run.createdBy === actorId) throw forbidden('SELF_APPROVAL_FORBIDDEN');
      const lines = await tx.select().from(payrollLines).where(eq(payrollLines.payrollRunId, id));
      const journal: Parameters<typeof postJournal>[1]['lines'] = [];
      let totalCost = 0n;
      for (const l of lines) {
        const cost = m(l.grossPay) + m(l.allowances) + m(l.overtimePay);
        totalCost += cost;
        // Per-order labour lines (dimension orderId) for event profitability; remainder is overhead.
        const asg = await tx.select({ a: eventAssignments, e: employees }).from(eventAssignments).innerJoin(employees, eq(employees.id, eventAssignments.employeeId)).innerJoin(events, eq(events.orderId, eventAssignments.orderId)).innerJoin(orders, eq(orders.id, eventAssignments.orderId)).where(and(eq(eventAssignments.employeeId, l.employeeId), isNull(eventAssignments.cancelledAt), ne(orders.operationalStatus, 'cancelled'), gte(events.eventDate, run.periodStart), lte(events.eventDate, run.periodEnd)));
        let allocated = m(l.eventLaborAllocated);
        for (const x of asg) {
          if (allocated <= 0n) break;
          const share = x.a.laborCost ? m(x.a.laborCost) : x.e.compensationType === 'per_event' && x.e.perEventRate ? m(x.e.perEventRate) : 0n;
          const amt = share > allocated ? allocated : share;
          if (amt > 0n) journal.push({ account: { key: 'salaries_expense' }, debit: amt, orderId: x.a.orderId, description: 'event labour' });
          allocated -= amt;
        }
        const overhead = cost - (m(l.eventLaborAllocated) - allocated);
        if (overhead > 0n) journal.push({ account: { key: 'salaries_expense' }, debit: overhead, description: 'payroll' });
        if (m(l.advancesRecovered) > 0n) {
          journal.push({ account: { key: 'employee_advances' }, credit: m(l.advancesRecovered) });
          let left = m(l.advancesRecovered);
          const open = await tx.select().from(employeeAdvances).where(and(eq(employeeAdvances.employeeId, l.employeeId), eq(employeeAdvances.status, 'open'))).orderBy(asc(employeeAdvances.issuedOn));
          for (const a of open) {
            if (left <= 0n) break;
            const rem = m(a.amount) - m(a.repaidAmount);
            const take = rem > left ? left : rem;
            await tx.update(employeeAdvances).set({ repaidAmount: s(m(a.repaidAmount) + take), status: take === rem ? 'repaid' : 'open' }).where(eq(employeeAdvances.id, a.id));
            left -= take;
          }
        }
      }
      const liabilities = lines.reduce((a, l) => a + m(l.netPay) + m(l.deductions), 0n);
      journal.push({ account: { key: 'payroll_liabilities' }, credit: liabilities });
      if (totalCost > 0n) await postJournal(tx, { entryDate: run.periodEnd, description: `Payroll ${run.number}`, sourceType: 'payroll_run', sourceId: run.id, idempotencyKey: `payroll:${run.id}`, postedBy: actorId, lines: journal });
      await tx.update(payrollRuns).set({ status: 'posted', approvedBy: actorId, approvedAt: new Date(), postedAt: new Date() }).where(eq(payrollRuns.id, id));
      await audit(c, { action: 'payroll.posted', entityType: 'payroll_run', entityId: id, metadata: { number: run.number, employees: lines.length } }, tx);
    });
    return c.json({ ok: true });
  });
  route(app, 'POST', '/api/payroll-runs/:id/pay', perm('payroll.post'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, payrollPaySchema);
    const actorId = c.get('auth').user.id;
    const out = await c.get('db').transaction((tx) =>
      once(tx, 'payroll_pay', input.idempotencyKey, actorId, { path: c.req.path, body: input }, async () => {
        const [run] = await tx.select().from(payrollRuns).where(eq(payrollRuns.id, id)).for('update');
        if (!run) throw notFound();
        if (run.status !== 'posted') throw new ApiError(409, 'DOCUMENT_NOT_APPROVED', { status: run.status });
        const already = await tx.select({ id: employeePayments.id }).from(employeePayments).where(eq(employeePayments.payrollRunId, id));
        if (already.length) throw new ApiError(409, 'ALREADY_REVERSED', { reason: 'already_paid' });
        const [pm] = await tx.select().from(paymentMethods).where(eq(paymentMethods.id, input.paymentMethodId));
        if (!pm?.defaultCashBankAccountId) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'paymentMethodId', code: 'invalid' }]);
        const cb = await cashAccountFor(tx, pm.defaultCashBankAccountId);
        const paidOn = input.paidOn ?? businessDate(new Date());
        const lines = await tx.select().from(payrollLines).where(eq(payrollLines.payrollRunId, id));
        let total = 0n;
        for (const l of lines) {
          if (m(l.netPay) <= 0n) continue;
          const number = await nextNumber(tx, { key: 'employee_payment', prefix: 'EMP', yearly: true });
          await tx.insert(employeePayments).values({ number, employeeId: l.employeeId, payrollRunId: id, amount: l.netPay, paidOn, idempotencyKey: `payroll_pay:${id}:${l.employeeId}`, createdBy: actorId });
          total += m(l.netPay);
        }
        await postJournal(tx, { entryDate: paidOn, description: `Salaries paid ${run.number}`, sourceType: 'payroll_payment', sourceId: id, idempotencyKey: `payroll_payment:${id}`, postedBy: actorId, lines: [{ account: { key: 'payroll_liabilities' }, debit: total }, { account: { id: cb.accountId }, credit: total }] });
        await audit(c, { action: 'payroll.paid', entityType: 'payroll_run', entityId: id, metadata: { number: run.number, total: s(total) } }, tx);
        return { total: s(total) };
      }),
    );
    return c.json({ ...out.result, replay: out.replay });
  });
}
