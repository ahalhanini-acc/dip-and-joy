import { describe, expect, it } from 'vitest';
import { INQUIRY_TRANSITIONS, OPERATIONAL_STATUSES, ORDER_TRANSITIONS, PERMISSION_KEYS, findTransition, maskPhone, normalizePhone } from '../src';

describe('normalizePhone (Jordan)', () => {
  it.each([
    ['0791234567', '+962791234567'],
    ['791234567', '+962791234567'],
    ['00962791234567', '+962791234567'],
    ['+962 79 123 4567', '+962791234567'],
    ['+962 (0)79-123-4567', '+962791234567'],
    ['٠٧٩١٢٣٤٥٦٧', '+962791234567'],
    ['962791234567', '+962791234567'],
    ['065512345', '+96265512345'],
    ['+44 20 7946 0958', '+442079460958'],
  ])('%s → %s', (input, out) => expect(normalizePhone(input)).toBe(out));

  it.each(['', '12', 'abc', '07912', '+1', null])('rejects %s', (input) => expect(normalizePhone(input as string)).toBeNull());

  it('masks phones keeping the last 3 digits', () => {
    expect(maskPhone('0791234567')).toBe('•••••567');
    expect(maskPhone(null)).toBeNull();
  });
});

describe('order state machine', () => {
  it('only uses known statuses and catalog permission keys', () => {
    for (const t of ORDER_TRANSITIONS) {
      expect(OPERATIONAL_STATUSES).toContain(t.from);
      expect(OPERATIONAL_STATUSES).toContain(t.to);
      expect(PERMISSION_KEYS).toContain(t.permission);
    }
  });

  it('every non-terminal status can progress or be cancelled; terminal statuses cannot move', () => {
    for (const s of OPERATIONAL_STATUSES) {
      const out = ORDER_TRANSITIONS.filter((t) => t.from === s);
      if (s === 'cancelled' || s === 'operationally_closed') expect(out, s).toEqual([]);
      else expect(out.length, s).toBeGreaterThan(0);
    }
  });

  it('cannot skip stages (e.g. draft → confirmed, ready → returned)', () => {
    expect(findTransition('draft', 'confirmed')).toBeUndefined();
    expect(findTransition('ready_for_departure', 'returned')).toBeUndefined();
    expect(findTransition('in_service', 'operationally_closed')).toBeUndefined();
  });

  it('departure requires the checklist; closure requires manager approval key; cancel requires a reason', () => {
    expect(findTransition('ready_for_departure', 'departed')?.requires).toContain('departure_checklist_complete');
    expect(findTransition('awaiting_manager_approval', 'operationally_closed')?.permission).toBe('events.approve');
    expect(findTransition('draft', 'cancelled')?.reasonRequired).toBe(true);
    expect(findTransition('departed', 'cancelled')).toBeUndefined();
  });

  it('inquiries can only reach "converted" through conversion', () => {
    for (const targets of Object.values(INQUIRY_TRANSITIONS)) expect(targets).not.toContain('converted');
  });
});
