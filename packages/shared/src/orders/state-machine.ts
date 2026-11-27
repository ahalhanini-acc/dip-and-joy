import type { PermissionKey } from '../permissions/catalog';

/**
 * Validated operational state machine for orders (spec §11). Users never set the status field directly:
 * every change goes through a transition listed here, is checked server-side (permission + prerequisites),
 * and is written to order_status_history.
 *
 * `requires` names a prerequisite check implemented by the backend. A prerequisite whose module has not
 * been built yet BLOCKS the transition (it never silently passes).
 */
export const OPERATIONAL_STATUSES = [
  'new_request',
  'draft',
  'quotation_prepared',
  'awaiting_customer_approval',
  'confirmed',
  'scheduled',
  'preparing',
  'ready_for_departure',
  'departed',
  'at_venue',
  'in_service',
  'service_completed',
  'returning',
  'returned',
  'under_reconciliation',
  'awaiting_manager_approval',
  'operationally_closed',
  'cancelled',
] as const;
export type OperationalStatus = (typeof OPERATIONAL_STATUSES)[number];

export const FINANCIAL_STATUSES = ['not_invoiced', 'deposit_received', 'unpaid', 'partially_paid', 'fully_paid', 'overdue', 'refunded', 'written_off'] as const;
export type FinancialStatus = (typeof FINANCIAL_STATUSES)[number];

export type TransitionRequirement =
  | 'quotation_version_exists'
  | 'quotation_sent'
  | 'quotation_accepted'
  | 'reservations_confirmed'
  | 'materials_issued'
  | 'departure_checklist_complete'
  | 'returns_recorded'
  | 'reconciliation_balanced'
  | 'mandatory_tasks_complete'
  | 'no_issued_materials_outstanding';

export interface Transition {
  from: OperationalStatus;
  to: OperationalStatus;
  permission: PermissionKey;
  requires?: TransitionRequirement[];
  reasonRequired?: boolean;
  /** Performed by the system (e.g. customer acceptance), not offered as a manual action. */
  systemOnly?: boolean;
}

const CANCELLABLE: OperationalStatus[] = ['new_request', 'draft', 'quotation_prepared', 'awaiting_customer_approval', 'confirmed', 'scheduled', 'preparing', 'ready_for_departure'];

export const ORDER_TRANSITIONS: readonly Transition[] = [
  { from: 'new_request', to: 'draft', permission: 'orders.edit' },
  { from: 'draft', to: 'quotation_prepared', permission: 'quotations.create', requires: ['quotation_version_exists'] },
  { from: 'quotation_prepared', to: 'awaiting_customer_approval', permission: 'quotations.send', requires: ['quotation_sent'] },
  { from: 'awaiting_customer_approval', to: 'quotation_prepared', permission: 'quotations.revise' },
  { from: 'awaiting_customer_approval', to: 'confirmed', permission: 'orders.transition', requires: ['quotation_accepted'], systemOnly: true },
  { from: 'confirmed', to: 'scheduled', permission: 'orders.transition', requires: ['reservations_confirmed'] },
  // Material change after acceptance → revised quotation requiring new acceptance (spec §16).
  { from: 'confirmed', to: 'quotation_prepared', permission: 'quotations.revise', reasonRequired: true },
  { from: 'scheduled', to: 'quotation_prepared', permission: 'quotations.revise', reasonRequired: true },
  { from: 'scheduled', to: 'preparing', permission: 'events.prepare' },
  { from: 'preparing', to: 'ready_for_departure', permission: 'events.materials.issue', requires: ['materials_issued'] },
  { from: 'ready_for_departure', to: 'departed', permission: 'events.execution.record', requires: ['departure_checklist_complete'] },
  { from: 'departed', to: 'at_venue', permission: 'events.execution.record' },
  { from: 'at_venue', to: 'in_service', permission: 'events.execution.record' },
  { from: 'in_service', to: 'service_completed', permission: 'events.execution.record' },
  { from: 'service_completed', to: 'returning', permission: 'events.execution.record' },
  { from: 'returning', to: 'returned', permission: 'events.execution.record' },
  { from: 'returned', to: 'under_reconciliation', permission: 'events.materials.return', requires: ['returns_recorded'] },
  { from: 'under_reconciliation', to: 'awaiting_manager_approval', permission: 'events.reconcile', requires: ['reconciliation_balanced'] },
  { from: 'awaiting_manager_approval', to: 'under_reconciliation', permission: 'events.approve', reasonRequired: true },
  { from: 'awaiting_manager_approval', to: 'operationally_closed', permission: 'events.approve', requires: ['mandatory_tasks_complete'] },
  ...CANCELLABLE.map((from) => ({ from, to: 'cancelled' as const, permission: 'orders.cancel' as const, reasonRequired: true, requires: ['no_issued_materials_outstanding' as const] })),
];

export function findTransition(from: OperationalStatus, to: OperationalStatus): Transition | undefined {
  return ORDER_TRANSITIONS.find((t) => t.from === from && t.to === to);
}

export function nextTransitions(from: OperationalStatus): Transition[] {
  return ORDER_TRANSITIONS.filter((t) => t.from === from);
}

/** Order fields (event info, carts) may be edited only before the customer accepted a quotation. */
export const EDITABLE_STATUSES: readonly OperationalStatus[] = ['new_request', 'draft', 'quotation_prepared'];

/** Statuses where the order still needs its resources (reservations stay active). */
export const ACTIVE_BOOKING_STATUSES: readonly OperationalStatus[] = OPERATIONAL_STATUSES.filter((s) => s !== 'cancelled' && s !== 'operationally_closed');

export const INQUIRY_STATUSES = ['new', 'contacted', 'follow_up_required', 'interested', 'converted', 'lost', 'cancelled'] as const;
export type InquiryStatus = (typeof INQUIRY_STATUSES)[number];

/** Manual inquiry status changes. `converted` is only reachable through the convert action. */
export const INQUIRY_TRANSITIONS: Record<InquiryStatus, readonly InquiryStatus[]> = {
  new: ['contacted', 'follow_up_required', 'interested', 'lost', 'cancelled'],
  contacted: ['follow_up_required', 'interested', 'lost', 'cancelled'],
  follow_up_required: ['contacted', 'interested', 'lost', 'cancelled'],
  interested: ['follow_up_required', 'contacted', 'lost', 'cancelled'],
  lost: ['contacted'],
  cancelled: ['contacted'],
  converted: [],
};
