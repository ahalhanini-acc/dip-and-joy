/**
 * AUDIT Section 11 — read-only data-quality queries on Neon DEV.
 * Safety: goes through requireDevDatabase() (DB_TARGET=dev + denylist + pinned fingerprint) and runs every query
 * inside `BEGIN TRANSACTION READ ONLY` … `ROLLBACK`, so Postgres itself rejects any write. Prints counts only.
 * Run: npx tsx audit/tools/dev-data-quality.mts
 */
import { Pool, neonConfig } from '@neondatabase/serverless';
import { requireDevDatabase, redact } from '../../packages/db/scripts/env';

neonConfig.webSocketConstructor ??= WebSocket;
const Q: [string, string][] = [
  ['posted journal entries', `select count(*) from journal_entries where status='posted'`],
  ['UNBALANCED posted entries', `select count(*) from (select e.id from journal_entries e join journal_entry_lines l on l.journal_entry_id=e.id where e.status='posted' group by e.id having sum(l.debit)<>sum(l.credit)) x`],
  ['posted entries without lines', `select count(*) from journal_entries e where status='posted' and not exists (select 1 from journal_entry_lines l where l.journal_entry_id=e.id)`],
  ['trial balance difference (debits-credits)', `select coalesce(sum(l.debit)-sum(l.credit),0)::text from journal_entry_lines l join journal_entries e on e.id=l.journal_entry_id and e.status='posted'`],
  ['negative stock balances', `select count(*) from stock_balances where on_hand < 0`],
  ['negative product valuations', `select count(*) from product_valuations where quantity_on_hand < 0 or total_value < 0`],
  ['orders whose custody qty is 0 (fully returned)', `select count(*) from (select l.order_id from inventory_locations l join stock_balances b on b.location_id=l.id where l.location_type='event_custody' group by l.order_id having sum(b.on_hand)=0) x`],
  ['…of which event_custody GL balance ≠ 0 (valuation drift, DJ-AUDIT-0006)', `select count(*) from (select l.order_id from inventory_locations l join stock_balances b on b.location_id=l.id where l.location_type='event_custody' group by l.order_id having sum(b.on_hand)=0) z where (select coalesce(sum(jl.debit-jl.credit),0) from journal_entry_lines jl join journal_entries e on e.id=jl.journal_entry_id and e.status='posted' join accounts a on a.id=jl.account_id where a.system_key='event_custody' and jl.order_id=z.order_id) <> 0`],
  ['total event_custody GL balance on orders with 0 custody qty', `select coalesce(sum(v),0)::text from (select (select coalesce(sum(jl.debit-jl.credit),0) from journal_entry_lines jl join journal_entries e on e.id=jl.journal_entry_id and e.status='posted' join accounts a on a.id=jl.account_id where a.system_key='event_custody' and jl.order_id=z.order_id) v from (select l.order_id from inventory_locations l join stock_balances b on b.location_id=l.id where l.location_type='event_custody' group by l.order_id having sum(b.on_hand)=0) z) y`],
  ['invoices with outstanding < 0', `select count(*) from invoices where total - amount_paid - amount_credited - amount_written_off < 0`],
  ['invoices whose line totals ≠ subtotal', `select count(*) from invoices i where i.subtotal <> (select coalesce(sum(line_total),0) from invoice_lines l where l.invoice_id=i.id)`],
  ['duplicate issued invoice numbers', `select count(*) from (select number from invoices group by number having count(*)>1) x`],
  ['payments allocated beyond their amount', `select count(*) from (select p.id from payments p join payment_allocations a on a.payment_id=p.id group by p.id, p.amount having sum(a.amount) > p.amount) x`],
  ['duplicate customers by normalized phone (active)', `select count(*) from (select phone_primary_normalized from customers where deleted_at is null and phone_primary_normalized is not null group by 1 having count(*)>1) x`],
  ['overlapping active cart reservations', `select count(*) from resource_reservations a join resource_reservations b on a.id<b.id and a.resource_type=b.resource_type and a.resource_id=b.resource_id and a.status in ('hold','confirmed') and b.status in ('hold','confirmed') and tstzrange(a.starts_at,a.ends_at,'[)') && tstzrange(b.starts_at,b.ends_at,'[)')`],
  ['orders closed without manager approval history', `select count(*) from orders o where o.operational_status='operationally_closed' and not exists (select 1 from order_status_history h where h.order_id=o.id and h.to_status='awaiting_manager_approval')`],
  ['AR control vs open invoices difference', `select ((select coalesce(sum(total-amount_paid-amount_credited-amount_written_off),0) from invoices where kind='invoice' and status not in ('draft','cancelled')) - (select coalesce(sum(l.debit-l.credit),0) from journal_entry_lines l join journal_entries e on e.id=l.journal_entry_id and e.status='posted' join accounts a on a.id=l.account_id where a.system_key='accounts_receivable'))::text`],
  ['table row counts: customers / orders / invoices / payments / stock_movements', `select (select count(*) from customers)||' / '||(select count(*) from orders)||' / '||(select count(*) from invoices)||' / '||(select count(*) from payments)||' / '||(select count(*) from stock_movements)`],
];

const { url } = requireDevDatabase();
const pool = new Pool({ connectionString: url });
const client = await pool.connect();
const out: Record<string, string> = {};
try {
  await client.query('BEGIN TRANSACTION READ ONLY');
  for (const [name, sql] of Q) {
    try {
      out[name] = String(Object.values((await client.query(sql)).rows[0] ?? {})[0]);
    } catch (e) {
      out[name] = `QUERY_ERROR: ${redact((e as Error).message).slice(0, 120)}`;
      await client.query('ROLLBACK');
      await client.query('BEGIN TRANSACTION READ ONLY');
    }
  }
  // Prove the session is read-only: a write must be rejected by Postgres.
  try {
    await client.query(`create temporary table audit_write_probe(x int)`);
    out['READ-ONLY proof'] = 'FAILED: write was accepted';
  } catch (e) {
    out['READ-ONLY proof'] = `write rejected: ${(e as Error).message.slice(0, 80)}`;
  }
} finally {
  await client.query('ROLLBACK').catch(() => {});
  client.release();
  await pool.end();
}
console.log(JSON.stringify(out, null, 1));
