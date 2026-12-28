# Eqaa Cloud Worker

Zero-cost Cloudflare Worker providing:

1. **24/7 iPadOS PWA Web Push** (pure Web Crypto RFC 8291 `aes128gcm` + Apple APNs ES256 VAPID + per-minute Cron).
2. **Permanent Google Drive OAuth Broker** (OAuth 2.0 Authorization Code + PKCE S256 + AES-256-GCM encrypted `refresh_token` in KV + single-use 60s `#eqaa_drive_otp` handoff).

## Local Checks

```bash
cd cloudflare-worker
npm install
npm run typecheck
npm test
```

## Go-Live Steps (Do NOT run until approved)

1. Create KV namespaces:
   ```bash
   npx wrangler kv namespace create EQAA_KV
   npx wrangler kv namespace create EQAA_KV --preview
   ```
   Put the returned IDs into `wrangler.toml`.

2. Generate VAPID keys and encryption key:
   ```bash
   npx web-push generate-vapid-keys
   openssl rand -base64 32
   ```

3. Upload secrets to Cloudflare:
   ```bash
   npx wrangler secret put VAPID_PUBLIC_KEY
   npx wrangler secret put VAPID_PRIVATE_KEY
   npx wrangler secret put VAPID_SUBJECT
   npx wrangler secret put GOOGLE_CLIENT_ID
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   npx wrangler secret put SESSION_ENC_KEY
   ```

4. Deploy the Worker:
   ```bash
   npx wrangler deploy
   ```

5. In Google Cloud Console (OAuth 2.0 Web Client), add Authorized Redirect URI:
   ```
   https://<your-worker-url>/auth/google/callback
   ```

6. Build & deploy the `HABIT-TRACKER` frontend with:
   ```
   VITE_EQAA_CLOUD_URL=https://<your-worker-url>
   ```
