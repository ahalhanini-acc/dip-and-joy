import type { PermissionKey } from '@dj/shared';
import type { Hono, MiddlewareHandler } from 'hono';
import type { AppEnv } from '../env';
import { requireAuth, requirePermission } from '../middleware/auth';

/**
 * Route registry: every API route declares its access level here. Tests and the smoke check iterate this list
 * to prove that every protected route returns 401 unauthenticated and 403 without its permission key.
 */
export type Access = { kind: 'public' } | { kind: 'authenticated'; allowWhilePasswordChangeRequired?: boolean } | { kind: 'permission'; key: PermissionKey };

export interface RouteDef {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  access: Access;
}

export const ROUTE_REGISTRY: RouteDef[] = [];

export const PUBLIC: Access = { kind: 'public' };
export const AUTHENTICATED: Access = { kind: 'authenticated' };
export const perm = (key: PermissionKey): Access => ({ kind: 'permission', key });

export function route(
  app: Hono<AppEnv>,
  method: RouteDef['method'],
  path: string,
  access: Access,
  handler: MiddlewareHandler<AppEnv>,
) {
  if (!ROUTE_REGISTRY.some((r) => r.method === method && r.path === path)) ROUTE_REGISTRY.push({ method, path, access });
  const chain: MiddlewareHandler<AppEnv>[] = [];
  if (access.kind !== 'public') {
    chain.push(requireAuth({ allowWhilePasswordChangeRequired: access.kind === 'authenticated' && !!access.allowWhilePasswordChangeRequired }));
  }
  if (access.kind === 'permission') chain.push(requirePermission(access.key));
  chain.push(handler);
  app.on(method, path, ...(chain as [MiddlewareHandler<AppEnv>]));
}
