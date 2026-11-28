import type { DeployEnv } from '@dj/db';

declare const __DJ_DEPLOY_ENV__: string | undefined;

/**
 * Environment this Worker bundle was BUILT for. Injected at bundle time by `define` in wrangler.jsonc (per environment),
 * so it cannot be overridden by `.dev.vars` or secrets. Anything unknown is treated as development (fail closed).
 */
export const DEPLOY_ENV: DeployEnv = typeof __DJ_DEPLOY_ENV__ === 'string' && (__DJ_DEPLOY_ENV__ === 'production' || __DJ_DEPLOY_ENV__ === 'staging') ? __DJ_DEPLOY_ENV__ : 'development';
