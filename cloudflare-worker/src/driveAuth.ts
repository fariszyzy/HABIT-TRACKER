import {
  base64UrlEncode,
  decodeKey32Bytes,
  decryptJsonWithAesGcm,
  encryptJsonWithAesGcm,
  extractBearerToken,
  getWorkerPublicOrigin,
  jsonResponse,
  parseAllowedOrigins,
  parseJsonBody,
  randomBase64Url,
  redirectResponse,
  sha256Bytes,
  sha256Hex,
  validateReturnToUrl,
  type Env,
} from './env.ts';

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const GOOGLE_DRIVE_ABOUT_URL =
  'https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress)';
const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

const OAUTH_STATE_PREFIX = 'oauth:state:';
const OAUTH_OTP_PREFIX = 'oauth:otp:';
const DRIVE_SESSION_PREFIX = 'drive:sess:';
const STATE_TTL_SECONDS = 600; // 10 min
const OTP_TTL_SECONDS = 60; // 60 sec single-use handoff

interface StoredOAuthState {
  returnTo: string;
  codeVerifier: string;
  createdAt: number;
}

interface EncryptedDriveSession {
  refreshToken: string;
  userDisplayName: string;
  userEmail: string;
}

interface EncryptedOtpPayload {
  sessionToken: string;
  accessToken: string;
  expiresAt: number;
  userDisplayName: string;
  userEmail: string;
  createdAt: number;
}

interface GoogleTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
}

function getDriveAuthSecrets(env: Env): {
  clientId: string;
  clientSecret: string;
  encKey: Uint8Array<ArrayBuffer>;
} | null {
  const clientId = (env.GOOGLE_CLIENT_ID ?? '').trim();
  const clientSecret = (env.GOOGLE_CLIENT_SECRET ?? '').trim();
  const encKey = decodeKey32Bytes(env.SESSION_ENC_KEY);
  if (!clientId || !clientSecret || !encKey) return null;
  return { clientId, clientSecret, encKey };
}

function appendHashFragment(baseUrl: string, key: string, value: string): string {
  const cleanBase = baseUrl.split('#')[0];
  return `${cleanBase}#${key}=${encodeURIComponent(value)}`;
}

async function fetchDriveProfile(
  accessToken: string,
  doFetch: typeof fetch,
): Promise<{ displayName: string; email: string }> {
  try {
    const response = await doFetch(GOOGLE_DRIVE_ABOUT_URL, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) return { displayName: '', email: '' };
    const data = (await response.json()) as {
      user?: { displayName?: unknown; emailAddress?: unknown };
    };
    return {
      displayName: typeof data.user?.displayName === 'string' ? data.user.displayName.trim() : '',
      email: typeof data.user?.emailAddress === 'string' ? data.user.emailAddress.trim() : '',
    };
  } catch {
    return { displayName: '', email: '' };
  }
}

export async function handleGoogleAuthStart(
  request: Request,
  env: Env,
  nowMs = Date.now(),
): Promise<Response> {
  const allowedOrigins = parseAllowedOrigins(env);
  const url = new URL(request.url);
  const returnTo = validateReturnToUrl(url.searchParams.get('return_to'), allowedOrigins);
  if (!returnTo) {
    return jsonResponse({ error: 'invalid_return_to' }, 400, null);
  }

  const secrets = getDriveAuthSecrets(env);
  if (!secrets) {
    return jsonResponse({ error: 'oauth_not_configured' }, 503, null);
  }

  const state = randomBase64Url(32);
  const codeVerifier = randomBase64Url(32);
  const codeChallenge = base64UrlEncode(await sha256Bytes(codeVerifier));
  const redirectUri = `${getWorkerPublicOrigin(request, env)}/auth/google/callback`;

  const stateRecord: StoredOAuthState = {
    returnTo,
    codeVerifier,
    createdAt: nowMs,
  };
  await env.EQAA_KV.put(`${OAUTH_STATE_PREFIX}${state}`, JSON.stringify(stateRecord), {
    expirationTtl: STATE_TTL_SECONDS,
  });

  const authUrl = new URL(GOOGLE_AUTH_URL);
  authUrl.searchParams.set('client_id', secrets.clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', DRIVE_FILE_SCOPE);
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('prompt', 'consent');
  authUrl.searchParams.set('include_granted_scopes', 'true');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');

  return redirectResponse(authUrl.href, 302);
}

export async function handleGoogleAuthCallback(
  request: Request,
  env: Env,
  fetchImpl?: typeof fetch,
  nowMs = Date.now(),
): Promise<Response> {
  const url = new URL(request.url);
  const state = (url.searchParams.get('state') ?? '').trim();
  if (!state) {
    return jsonResponse({ error: 'missing_state' }, 400, null);
  }

  const stateKey = `${OAUTH_STATE_PREFIX}${state}`;
  const rawState = await env.EQAA_KV.get(stateKey);
  if (!rawState) {
    return jsonResponse({ error: 'invalid_or_expired_state' }, 400, null);
  }
  // Consume & delete immediately (single-use CSRF protection)
  await env.EQAA_KV.delete(stateKey);

  let storedState: StoredOAuthState;
  try {
    storedState = JSON.parse(rawState) as StoredOAuthState;
  } catch {
    return jsonResponse({ error: 'invalid_state_record' }, 400, null);
  }

  const allowedOrigins = parseAllowedOrigins(env);
  const safeReturnTo = validateReturnToUrl(storedState.returnTo, allowedOrigins);
  if (!safeReturnTo) {
    return jsonResponse({ error: 'invalid_return_to' }, 400, null);
  }

  const oauthError = (url.searchParams.get('error') ?? '').trim();
  if (oauthError) {
    return redirectResponse(appendHashFragment(safeReturnTo, 'eqaa_drive_error', oauthError), 302);
  }

  const code = (url.searchParams.get('code') ?? '').trim();
  if (!code) {
    return redirectResponse(appendHashFragment(safeReturnTo, 'eqaa_drive_error', 'missing_code'), 302);
  }

  const secrets = getDriveAuthSecrets(env);
  if (!secrets) {
    return redirectResponse(
      appendHashFragment(safeReturnTo, 'eqaa_drive_error', 'oauth_not_configured'),
      302,
    );
  }

  const doFetch = fetchImpl ?? fetch;
  const redirectUri = `${getWorkerPublicOrigin(request, env)}/auth/google/callback`;

  let tokenData: GoogleTokenResponse;
  try {
    const tokenResp = await doFetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: secrets.clientId,
        client_secret: secrets.clientSecret,
        code,
        code_verifier: storedState.codeVerifier,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
      }).toString(),
    });
    tokenData = (await tokenResp.json().catch(() => ({}))) as GoogleTokenResponse;
    if (!tokenResp.ok || !tokenData.access_token) {
      return redirectResponse(
        appendHashFragment(safeReturnTo, 'eqaa_drive_error', 'token_exchange_failed'),
        302,
      );
    }
  } catch {
    return redirectResponse(
      appendHashFragment(safeReturnTo, 'eqaa_drive_error', 'token_exchange_failed'),
      302,
    );
  }

  if (!tokenData.refresh_token || typeof tokenData.refresh_token !== 'string') {
    return redirectResponse(
      appendHashFragment(safeReturnTo, 'eqaa_drive_error', 'missing_refresh_token'),
      302,
    );
  }

  const expiresInSec =
    typeof tokenData.expires_in === 'number' && Number.isFinite(tokenData.expires_in) && tokenData.expires_in > 0
      ? tokenData.expires_in
      : 3600;
  const expiresAt = nowMs + expiresInSec * 1000;
  const profile = await fetchDriveProfile(tokenData.access_token, doFetch);

  const sessionToken = randomBase64Url(32);
  const sessionHash = await sha256Hex(sessionToken);
  const encryptedSession = await encryptJsonWithAesGcm(secrets.encKey, {
    refreshToken: tokenData.refresh_token,
    userDisplayName: profile.displayName,
    userEmail: profile.email,
  } satisfies EncryptedDriveSession);
  await env.EQAA_KV.put(`${DRIVE_SESSION_PREFIX}${sessionHash}`, encryptedSession);

  const otp = randomBase64Url(32);
  const otpHash = await sha256Hex(otp);
  const encryptedOtp = await encryptJsonWithAesGcm(secrets.encKey, {
    sessionToken,
    accessToken: tokenData.access_token,
    expiresAt,
    userDisplayName: profile.displayName,
    userEmail: profile.email,
    createdAt: nowMs,
  } satisfies EncryptedOtpPayload);
  await env.EQAA_KV.put(`${OAUTH_OTP_PREFIX}${otpHash}`, encryptedOtp, {
    expirationTtl: OTP_TTL_SECONDS,
  });

  // Pass OTP strictly in URL hash fragment so it is never sent in Referer/server logs
  return redirectResponse(appendHashFragment(safeReturnTo, 'eqaa_drive_otp', otp), 302);
}

export async function handleGoogleAuthExchange(
  request: Request,
  env: Env,
  corsOrigin: string | null,
  nowMs = Date.now(),
): Promise<Response> {
  const secrets = getDriveAuthSecrets(env);
  if (!secrets) {
    return jsonResponse({ error: 'oauth_not_configured' }, 503, corsOrigin);
  }

  const parsed = await parseJsonBody<{ otp?: unknown }>(request);
  if (!parsed.ok) {
    return jsonResponse({ error: parsed.error }, 400, corsOrigin);
  }
  const otp = typeof parsed.data.otp === 'string' ? parsed.data.otp.trim() : '';
  if (!otp) {
    return jsonResponse({ error: 'missing_otp' }, 400, corsOrigin);
  }

  const otpKey = `${OAUTH_OTP_PREFIX}${await sha256Hex(otp)}`;
  const rawOtp = await env.EQAA_KV.get(otpKey);
  if (!rawOtp) {
    return jsonResponse({ error: 'invalid_or_expired_otp' }, 401, corsOrigin);
  }
  // Single-use: delete immediately before returning secrets
  await env.EQAA_KV.delete(otpKey);

  let payload: EncryptedOtpPayload;
  try {
    payload = await decryptJsonWithAesGcm<EncryptedOtpPayload>(secrets.encKey, rawOtp);
  } catch {
    return jsonResponse({ error: 'invalid_otp_payload' }, 401, corsOrigin);
  }

  if (nowMs - payload.createdAt > OTP_TTL_SECONDS * 1000) {
    return jsonResponse({ error: 'invalid_or_expired_otp' }, 401, corsOrigin);
  }

  return jsonResponse(
    {
      sessionToken: payload.sessionToken,
      accessToken: payload.accessToken,
      expiresAt: payload.expiresAt,
      userDisplayName: payload.userDisplayName,
      userEmail: payload.userEmail,
    },
    200,
    corsOrigin,
  );
}

export async function handleGoogleAuthToken(
  request: Request,
  env: Env,
  corsOrigin: string | null,
  fetchImpl?: typeof fetch,
  nowMs = Date.now(),
): Promise<Response> {
  const secrets = getDriveAuthSecrets(env);
  if (!secrets) {
    return jsonResponse({ error: 'oauth_not_configured' }, 503, corsOrigin);
  }

  const sessionToken = extractBearerToken(request);
  if (!sessionToken) {
    return jsonResponse({ error: 'missing_session_token' }, 401, corsOrigin);
  }

  const sessKey = `${DRIVE_SESSION_PREFIX}${await sha256Hex(sessionToken)}`;
  const rawSession = await env.EQAA_KV.get(sessKey);
  if (!rawSession) {
    return jsonResponse({ error: 'session_revoked' }, 401, corsOrigin);
  }

  let session: EncryptedDriveSession;
  try {
    session = await decryptJsonWithAesGcm<EncryptedDriveSession>(secrets.encKey, rawSession);
  } catch {
    await env.EQAA_KV.delete(sessKey);
    return jsonResponse({ error: 'session_revoked' }, 401, corsOrigin);
  }

  const doFetch = fetchImpl ?? fetch;
  try {
    const response = await doFetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: secrets.clientId,
        client_secret: secrets.clientSecret,
        refresh_token: session.refreshToken,
        grant_type: 'refresh_token',
      }).toString(),
    });
    const data = (await response.json().catch(() => ({}))) as GoogleTokenResponse;

    if (data.error === 'invalid_grant' || (response.status === 400 && data.error === 'invalid_grant')) {
      await env.EQAA_KV.delete(sessKey);
      return jsonResponse({ error: 'session_revoked' }, 401, corsOrigin);
    }

    if (!response.ok || !data.access_token) {
      return jsonResponse({ error: 'token_refresh_failed' }, 502, corsOrigin);
    }

    if (typeof data.refresh_token === 'string' && data.refresh_token && data.refresh_token !== session.refreshToken) {
      const updated = await encryptJsonWithAesGcm(secrets.encKey, {
        ...session,
        refreshToken: data.refresh_token,
      } satisfies EncryptedDriveSession);
      await env.EQAA_KV.put(sessKey, updated);
    }

    const expiresInSec =
      typeof data.expires_in === 'number' && Number.isFinite(data.expires_in) && data.expires_in > 0
        ? data.expires_in
        : 3600;

    return jsonResponse(
      {
        accessToken: data.access_token,
        expiresAt: nowMs + expiresInSec * 1000,
        userDisplayName: session.userDisplayName,
        userEmail: session.userEmail,
      },
      200,
      corsOrigin,
    );
  } catch {
    return jsonResponse({ error: 'token_refresh_failed' }, 502, corsOrigin);
  }
}

export async function handleGoogleAuthDisconnect(
  request: Request,
  env: Env,
  corsOrigin: string | null,
  fetchImpl?: typeof fetch,
): Promise<Response> {
  const sessionToken = extractBearerToken(request);
  if (!sessionToken) {
    return jsonResponse({ error: 'missing_session_token' }, 401, corsOrigin);
  }

  const sessKey = `${DRIVE_SESSION_PREFIX}${await sha256Hex(sessionToken)}`;
  const rawSession = await env.EQAA_KV.get(sessKey);
  if (rawSession) {
    const encKey = decodeKey32Bytes(env.SESSION_ENC_KEY);
    if (encKey) {
      try {
        const session = await decryptJsonWithAesGcm<EncryptedDriveSession>(encKey, rawSession);
        const doFetch = fetchImpl ?? fetch;
        await doFetch(GOOGLE_REVOKE_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: session.refreshToken }).toString(),
        }).catch(() => {});
      } catch {
        // Best-effort revoke; always delete KV record below
      }
    }
    await env.EQAA_KV.delete(sessKey);
  }

  return jsonResponse({ ok: true }, 200, corsOrigin);
}
