import { Pool, neonConfig } from '@neondatabase/serverless';
import { requireDevDatabase } from '../../packages/db/scripts/env';
neonConfig.webSocketConstructor ??= WebSocket;
const { url } = requireDevDatabase();
const pool = new Pool({ connectionString: url });
const c = await pool.connect();
await c.query('BEGIN TRANSACTION READ ONLY');
console.log((await c.query(`select code, system_key, account_type, is_postable from accounts where system_key in ('accrued_expenses','transport_expense')`)).rows);
await c.query('ROLLBACK'); c.release(); await pool.end();
