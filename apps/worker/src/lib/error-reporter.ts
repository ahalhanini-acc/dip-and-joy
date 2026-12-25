/**
 * Error monitoring (Protection A). No paid service is required:
 *
 * 1. Every unexpected error is written as ONE structured JSON line (`event: "dj.error"`). Cloudflare Workers
 *    Observability (enabled in wrangler.jsonc) stores and indexes these, so they can be searched and alerted on in the
 *    Cloudflare dashboard (Workers → Observability → filter `event = dj.error`).
 * 2. Optionally, when the secret ALERT_WEBHOOK_URL is set (any HTTPS webhook: Slack, Discord, Google Chat, Teams,
 *    a free uptime/alert service…), a short alert is POSTed there too.
 *
 * Rules: everything is scrubbed (connection strings, tokens, cookies, e-mails, phone numbers) BEFORE it is logged or
 * sent; the same error is alerted at most once per THROTTLE_MS per isolate (repeats are counted); a failing webhook
 * never throws and never delays the response beyond WEBHOOK_TIMEOUT_MS.
 */

export type ErrorSource = 'http' | 'cron' | 'queue' | 'guard';

export interface ErrorReport {
  source: ErrorSource;
  error: unknown;
  method?: string;
  path?: string;
  /** Pre-generated reference (so a response can carry it while reporting continues in the background). */
  ref?: string;
}

export interface ErrorReporterOptions {
  appEnv: string;
  webhookUrl?: string | null;
  fetcher?: (url: string, init?: RequestInit) => Promise<Response>;
  log?: (line: string) => void;
  now?: () => number;
}

const THROTTLE_MS = 5 * 60_000;
const WEBHOOK_TIMEOUT_MS = 3_000;

/** Remove anything that could be a secret or personal data. Applied to every string that leaves the Worker. */
export function scrub(input: string): string {
  return input
    .replace(/postgres(ql)?:\/\/[^\s'"]+/gi, 'postgresql://[REDACTED]')
    .replace(/npg_[A-Za-z0-9]+/g, '[REDACTED]')
    .replace(/\bep-[a-z0-9-]+/gi, '[REDACTED]')
    .replace(/bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/(dj_sid|session|token|password|secret|key)=([^\s;&]+)/gi, '$1=[REDACTED]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED_EMAIL]')
    .replace(/\+?\d[\d\s-]{7,}\d/g, '[REDACTED_PHONE]')
    .slice(0, 500);
}

/** `/api/orders/<uuid>/hold` → `/api/orders/:id/hold` (stable grouping, no identifiers). */
export function routeOf(path: string | undefined): string | undefined {
  if (!path) return undefined;
  return path.split('?')[0]!.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id').replace(/\/f\/[A-Za-z0-9_-]{20,}/, '/f/:token');
}

function describe(error: unknown): { name: string; message: string } {
  if (error instanceof Error) return { name: error.name, message: scrub(error.message) };
  return { name: 'NonError', message: scrub(String(error)) };
}

export function newRef(): string {
  const b = new Uint8Array(6);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export function createErrorReporter(opts: ErrorReporterOptions) {
  const log = opts.log ?? ((l: string) => console.error(l));
  const now = opts.now ?? Date.now;
  const fetcher = opts.fetcher ?? ((u: string, i?: RequestInit) => fetch(u, i));
  const webhook = opts.webhookUrl && /^https:\/\//i.test(opts.webhookUrl) ? opts.webhookUrl : null;
  const seen = new Map<string, { at: number; repeats: number }>();

  async function report(r: ErrorReport): Promise<string> {
    const ref = r.ref ?? newRef();
    const { name, message } = describe(r.error);
    const route = routeOf(r.path);
    const line = { level: 'error', event: 'dj.error', ref, source: r.source, env: opts.appEnv, method: r.method, route, name, message, at: new Date(now()).toISOString() };
    try {
      log(JSON.stringify(line));
    } catch {
      /* logging must never throw */
    }
    if (!webhook) return ref;

    const fp = `${r.source}|${route ?? ''}|${name}|${message}`;
    const prev = seen.get(fp);
    if (prev && now() - prev.at < THROTTLE_MS) {
      prev.repeats++;
      return ref;
    }
    const repeats = prev?.repeats ?? 0;
    seen.set(fp, { at: now(), repeats: 0 });
    if (seen.size > 200) seen.delete(seen.keys().next().value!);

    const text = `[DIP & JOY ${opts.appEnv}] ${r.source}${route ? ` ${r.method ?? ''} ${route}` : ''}: ${name}: ${message} (ref ${ref})`;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), WEBHOOK_TIMEOUT_MS);
      // `text` is understood by Slack/Discord-style webhooks ("content" for Discord); the rest is for custom receivers.
      await fetcher(webhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, content: text, ...line, repeats }), signal: ctrl.signal }).finally(() => clearTimeout(timer));
    } catch {
      /* alerting is best-effort; the log line above is the source of truth */
    }
    return ref;
  }

  return { report };
}

export type ErrorReporter = ReturnType<typeof createErrorReporter>;

/** One reporter per isolate and configuration (keeps the throttle window). */
const reporters = new Map<string, ErrorReporter>();
export function reporterFor(env: { APP_ENV?: string; ALERT_WEBHOOK_URL?: string }): ErrorReporter {
  const k = `${env.APP_ENV ?? ''}|${env.ALERT_WEBHOOK_URL ?? ''}`;
  let r = reporters.get(k);
  if (!r) {
    r = createErrorReporter({ appEnv: env.APP_ENV ?? 'unknown', webhookUrl: env.ALERT_WEBHOOK_URL ?? null });
    reporters.set(k, r);
  }
  return r;
}
