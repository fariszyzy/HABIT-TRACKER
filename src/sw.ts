import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { clientsClaim } from 'workbox-core';
import { ExpirationPlugin } from 'workbox-expiration';
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';

interface SwPrecacheEntry {
  url: string;
  revision?: string | null;
}

interface SwExtendableEvent extends Event {
  waitUntil(promise: Promise<unknown>): void;
}

interface SwExtendableMessageEvent extends SwExtendableEvent {
  data?: { type?: string } | null;
}

interface SwPushMessageData {
  text?: () => string;
  json?: () => unknown;
}

interface SwPushEvent extends SwExtendableEvent {
  data?: SwPushMessageData | null;
}

interface SwNotificationData {
  url?: string;
  habitId?: string;
  dateKey?: string;
}

interface SwNotification {
  data?: SwNotificationData | null;
  close(): void;
}

interface SwNotificationClickEvent extends SwExtendableEvent {
  notification: SwNotification;
}

interface SwWindowClient {
  url: string;
  focused?: boolean;
  visibilityState?: DocumentVisibilityState;
  focus(): Promise<SwWindowClient>;
  navigate?(url: string): Promise<SwWindowClient | null>;
}

interface SwClients {
  matchAll(options?: { type?: string; includeUncontrolled?: boolean }): Promise<SwWindowClient[]>;
  openWindow(url: string): Promise<SwWindowClient | null>;
}

interface SwRegistration {
  showNotification(title: string, options?: NotificationOptions): Promise<void>;
}

interface SwGlobalScope {
  __WB_MANIFEST: Array<SwPrecacheEntry | string>;
  location: { origin: string };
  registration: SwRegistration;
  clients: SwClients;
  skipWaiting(): Promise<void>;
  addEventListener(type: 'message', listener: (event: SwExtendableMessageEvent) => void): void;
  addEventListener(type: 'push', listener: (event: SwPushEvent) => void): void;
  addEventListener(type: 'notificationclick', listener: (event: SwNotificationClickEvent) => void): void;
  addEventListener(type: string, listener: EventListener): void;
}

declare let self: SwGlobalScope;

const DEFAULT_TITLE = 'إيقاع';
const DEFAULT_BODY = 'لديك تذكير عادة اليوم في إيقاع.';
const DEFAULT_ICON = '/pwa-192x192.png';
const DEFAULT_TAG = 'eqaa-reminder';

interface ParsedPushPayload {
  title: string;
  body: string;
  tag: string;
  url: string;
  habitId?: string;
  dateKey?: string;
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function sanitizeSameOriginUrl(raw: unknown): string {
  const candidate = asNonEmptyString(raw);
  if (!candidate) return '/';
  if (candidate.startsWith('/') && !candidate.startsWith('//')) {
    return candidate;
  }
  try {
    const resolved = new URL(candidate, self.location.origin);
    if (resolved.origin === self.location.origin) {
      return `${resolved.pathname}${resolved.search}${resolved.hash}` || '/';
    }
  } catch {
    // Fall back to app root on malformed URLs
  }
  return '/';
}

function parsePushPayload(data: SwPushMessageData | null | undefined): ParsedPushPayload {
  let rawText = '';
  let parsed: unknown = undefined;

  if (data) {
    if (typeof data.text === 'function') {
      try {
        rawText = data.text();
      } catch {
        rawText = '';
      }
      if (rawText) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = undefined;
        }
      }
    } else if (typeof data.json === 'function') {
      try {
        parsed = data.json();
      } catch {
        parsed = undefined;
      }
    }
  }

  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const record = parsed as Record<string, unknown>;
    // Support both standard JSON push and Declarative Web Push ({ notification: { ... } })
    const declarative =
      record.notification && typeof record.notification === 'object' && !Array.isArray(record.notification)
        ? (record.notification as Record<string, unknown>)
        : null;

    const source = declarative ?? record;
    const nestedData =
      source.data && typeof source.data === 'object' && !Array.isArray(source.data)
        ? (source.data as Record<string, unknown>)
        : null;

    const habitId =
      asNonEmptyString(source.habitId) ??
      asNonEmptyString(nestedData?.habitId) ??
      asNonEmptyString(record.habitId);
    const dateKey =
      asNonEmptyString(source.dateKey) ??
      asNonEmptyString(nestedData?.dateKey) ??
      asNonEmptyString(record.dateKey);

    const title = asNonEmptyString(source.title) ?? asNonEmptyString(record.title) ?? DEFAULT_TITLE;
    const body = asNonEmptyString(source.body) ?? asNonEmptyString(record.body) ?? DEFAULT_BODY;
    const explicitTag = asNonEmptyString(source.tag) ?? asNonEmptyString(record.tag);
    const tag = explicitTag ?? (habitId && dateKey ? `eqaa-habit-${habitId}-${dateKey}` : DEFAULT_TAG);
    const url = sanitizeSameOriginUrl(
      source.navigate ?? source.url ?? nestedData?.url ?? record.url
    );

    return {
      title,
      body,
      tag,
      url,
      ...(habitId ? { habitId } : {}),
      ...(dateKey ? { dateKey } : {}),
    };
  }

  const textBody = asNonEmptyString(rawText);
  return {
    title: DEFAULT_TITLE,
    body: textBody ?? DEFAULT_BODY,
    tag: DEFAULT_TAG,
    url: '/',
  };
}

// Keep autoUpdate behavior and explicit SKIP_WAITING message compatibility for pwaUpdate.ts
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    void self.skipWaiting();
  }
});

void self.skipWaiting();
clientsClaim();

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

const navigationAllowlist: RegExp[] | undefined = import.meta.env.DEV ? [/^\/$/] : undefined;
registerRoute(
  new NavigationRoute(createHandlerBoundToURL('index.html'), {
    allowlist: navigationAllowlist,
  })
);

registerRoute(
  /^https:\/\/fonts\.googleapis\.com\/.*/i,
  new CacheFirst({
    cacheName: 'google-fonts-cache',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 10,
        maxAgeSeconds: 60 * 60 * 24 * 365,
      }),
      new CacheableResponsePlugin({
        statuses: [0, 200],
      }),
    ],
  }),
  'GET'
);

registerRoute(
  /^https:\/\/fonts\.gstatic\.com\/.*/i,
  new CacheFirst({
    cacheName: 'gstatic-fonts-cache',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 10,
        maxAgeSeconds: 60 * 60 * 24 * 365,
      }),
      new CacheableResponsePlugin({
        statuses: [0, 200],
      }),
    ],
  }),
  'GET'
);

self.addEventListener('push', (event) => {
  const payload = parsePushPayload(event.data);
  const notificationOptions: NotificationOptions = {
    body: payload.body,
    tag: payload.tag,
    icon: DEFAULT_ICON,
    badge: DEFAULT_ICON,
    dir: 'rtl',
    lang: 'ar',
    data: {
      url: payload.url,
      ...(payload.habitId ? { habitId: payload.habitId } : {}),
      ...(payload.dateKey ? { dateKey: payload.dateKey } : {}),
    },
  };

  event.waitUntil(self.registration.showNotification(payload.title, notificationOptions));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const safePath = sanitizeSameOriginUrl(event.notification.data?.url);
  const targetUrl = new URL(safePath, self.location.origin).href;

  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      const sameOriginClients = windowClients.filter((client) => {
        try {
          return new URL(client.url).origin === self.location.origin;
        } catch {
          return false;
        }
      });

      const existing =
        sameOriginClients.find((client) => client.focused) ??
        sameOriginClients.find((client) => client.visibilityState === 'visible') ??
        sameOriginClients[0];

      if (existing) {
        if (existing.url !== targetUrl && typeof existing.navigate === 'function') {
          try {
            await existing.navigate(targetUrl);
          } catch {
            // Still focus the existing window even if navigation is blocked
          }
        }
        return existing.focus();
      }

      return self.clients.openWindow(targetUrl);
    })()
  );
});
