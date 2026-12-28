import {
  handleCorsPreflight,
  isAllowedOrigin,
  jsonResponse,
  parseAllowedOrigins,
  type Env,
} from './env.ts';
import {
  handleGoogleAuthCallback,
  handleGoogleAuthDisconnect,
  handleGoogleAuthExchange,
  handleGoogleAuthStart,
  handleGoogleAuthToken,
} from './driveAuth.ts';
import {
  handleDeletePushSubscribe,
  handleGetVapidPublicKey,
  handlePostPushSubscribe,
  handlePostPushTest,
  handlePutPushReminders,
  handleScheduledPush,
} from './push.ts';

export interface WorkerRuntimeDeps {
  fetchImpl?: typeof fetch;
  now?: () => number;
}

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'DELETE', 'PATCH']);

export function createWorkerHandler(deps: WorkerRuntimeDeps = {}) {
  const getNow = () => (deps.now ? deps.now() : Date.now());

  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      const allowedOrigins = parseAllowedOrigins(env);
      const originHeader = request.headers.get('Origin');
      const corsOrigin =
        originHeader && isAllowedOrigin(originHeader, allowedOrigins)
          ? new URL(originHeader).origin
          : null;

      if (request.method === 'OPTIONS') {
        return handleCorsPreflight(request, allowedOrigins);
      }

      if (
        STATE_CHANGING_METHODS.has(request.method) &&
        originHeader &&
        !isAllowedOrigin(originHeader, allowedOrigins)
      ) {
        return jsonResponse({ error: 'origin_not_allowed' }, 403, null);
      }

      const url = new URL(request.url);
      const path = url.pathname.replace(/\/+$/, '') || '/';
      const method = request.method.toUpperCase();
      const nowMs = getNow();

      if (path === '/health') {
        if (method !== 'GET') return jsonResponse({ error: 'method_not_allowed' }, 405, corsOrigin);
        return jsonResponse({ ok: true, service: 'eqaa-cloud-worker' }, 200, corsOrigin);
      }

      if (path === '/push/vapid-public-key') {
        if (method !== 'GET') return jsonResponse({ error: 'method_not_allowed' }, 405, corsOrigin);
        return handleGetVapidPublicKey(env, corsOrigin);
      }

      if (path === '/push/subscribe') {
        if (method === 'POST') return handlePostPushSubscribe(request, env, corsOrigin, nowMs);
        if (method === 'DELETE') return handleDeletePushSubscribe(request, env, corsOrigin);
        return jsonResponse({ error: 'method_not_allowed' }, 405, corsOrigin);
      }

      if (path === '/push/reminders') {
        if (method !== 'PUT') return jsonResponse({ error: 'method_not_allowed' }, 405, corsOrigin);
        return handlePutPushReminders(request, env, corsOrigin, nowMs);
      }

      if (path === '/push/test') {
        if (method !== 'POST') return jsonResponse({ error: 'method_not_allowed' }, 405, corsOrigin);
        return handlePostPushTest(request, env, corsOrigin, deps.fetchImpl, nowMs);
      }

      if (path === '/auth/google/start') {
        if (method !== 'GET') return jsonResponse({ error: 'method_not_allowed' }, 405, null);
        return handleGoogleAuthStart(request, env, nowMs);
      }

      if (path === '/auth/google/callback') {
        if (method !== 'GET') return jsonResponse({ error: 'method_not_allowed' }, 405, null);
        return handleGoogleAuthCallback(request, env, deps.fetchImpl, nowMs);
      }

      if (path === '/auth/google/exchange') {
        if (method !== 'POST') return jsonResponse({ error: 'method_not_allowed' }, 405, corsOrigin);
        return handleGoogleAuthExchange(request, env, corsOrigin, nowMs);
      }

      if (path === '/auth/google/token') {
        if (method !== 'POST') return jsonResponse({ error: 'method_not_allowed' }, 405, corsOrigin);
        return handleGoogleAuthToken(request, env, corsOrigin, deps.fetchImpl, nowMs);
      }

      if (path === '/auth/google/disconnect') {
        if (method !== 'POST') return jsonResponse({ error: 'method_not_allowed' }, 405, corsOrigin);
        return handleGoogleAuthDisconnect(request, env, corsOrigin, deps.fetchImpl);
      }

      return jsonResponse({ error: 'not_found' }, 404, corsOrigin);
    },

    async scheduled(_controller: unknown, env: Env): Promise<void> {
      await handleScheduledPush(env, getNow(), deps.fetchImpl);
    },
  };
}

const worker = createWorkerHandler();
export default worker;
