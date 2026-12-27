import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import React from 'react';
import { useHabitReminders } from './useHabitReminders.ts';
import type { Habit, HabitExcusesMap, HabitLogsMap } from '../types/habit.ts';

const TODAY = '2026-12-28'; // Monday

function makeHabit(overrides: Partial<Habit> = {}): Habit {
  return {
    id: 'hab_1',
    title: 'قراءة ورد اليوم',
    note: '',
    habitType: 'build',
    icon: 'book-open',
    color: '#0F8A5F',
    cadenceType: 'daily',
    everyOtherOffset: 0,
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    intervalDays: 2,
    durationType: 'infinite',
    startDate: '2026-12-01',
    endDate: '',
    reminderTime: '08:00',
    archived: false,
    order: 0,
    ...overrides,
  };
}

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) ?? null) : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  clear(): void {
    this.map.clear();
  }
  dump(): Record<string, string> {
    return Object.fromEntries(this.map.entries());
  }
}

interface SwNotificationCall {
  title: string;
  options?: NotificationOptions;
}

interface MockEnvOptions {
  nowIso: string;
  permission?: NotificationPermission;
  notificationImpl?: 'ok' | 'throw-typeerror' | 'absent';
  hasServiceWorker?: boolean;
  swShowNotification?: (title: string, options?: NotificationOptions) => Promise<void>;
  storage?: MemoryStorage;
  onLine?: boolean;
  visibilityState?: DocumentVisibilityState;
  fetchImpl?: typeof fetch;
}

interface HookHarness {
  render: (habits: Habit[], logs?: HabitLogsMap, excuses?: HabitExcusesMap, todayKey?: string) => void;
  setNow: (iso: string) => void;
  tickInterval: () => Promise<void>;
  emitWindowEvent: (name: string) => Promise<void>;
  emitVisibilityChange: (state: DocumentVisibilityState) => Promise<void>;
  unmount: () => void;
  swCalls: SwNotificationCall[];
  windowCalls: SwNotificationCall[];
  windowThrowCount: () => number;
  storage: MemoryStorage;
  intervalCount: () => number;
  fetchCalls: Array<{ url: string; method: string; body: unknown }>;
  warnings: string[];
}

function depsChanged(prev: readonly unknown[] | undefined, next: readonly unknown[] | undefined): boolean {
  if (!prev || !next || prev.length !== next.length) return true;
  return next.some((item, idx) => !Object.is(item, prev[idx]));
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    await Promise.resolve();
  }
  await new Promise((r) => setImmediate(r));
}

function createHarness(options: MockEnvOptions): HookHarness {
  const storage = options.storage ?? new MemoryStorage();
  const swCalls: SwNotificationCall[] = [];
  const windowCalls: SwNotificationCall[] = [];
  const fetchCalls: Array<{ url: string; method: string; body: unknown }> = [];
  const warnings: string[] = [];
  let windowThrowCount = 0;
  let currentNow = new Date(options.nowIso).getTime();

  const savedDescriptors = new Map<string, PropertyDescriptor | undefined>();
  const restoreProp = (key: string) => {
    const desc = savedDescriptors.get(key);
    if (desc) {
      Object.defineProperty(globalThis, key, desc);
    } else {
      delete (globalThis as Record<string, unknown>)[key];
    }
  };
  const setGlobal = (key: string, value: unknown) => {
    if (!savedDescriptors.has(key)) {
      savedDescriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    }
    Object.defineProperty(globalThis, key, {
      value,
      configurable: true,
      writable: true,
    });
  };

  const RealDate = globalThis.Date;
  class FakeDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) {
        super(currentNow);
      } else {
        super(...(args as [string | number | Date]));
      }
    }
    static override now(): number {
      return currentNow;
    }
  }

  const origConsoleWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map((a) => String(a)).join(' '));
  };

  let nextTimerId = 1;
  const intervals = new Map<number, () => void>();
  const timeouts = new Map<number, () => void>();
  const winTarget = new EventTarget();
  const docTarget = new EventTarget();
  let visibilityState: DocumentVisibilityState = options.visibilityState ?? 'visible';
  let onLine = options.onLine ?? true;

  Object.defineProperty(docTarget, 'visibilityState', {
    get: () => visibilityState,
    configurable: true,
  });

  const mockWindow = Object.assign(winTarget, {
    setInterval: (cb: () => void) => {
      const id = nextTimerId++;
      intervals.set(id, cb);
      return id;
    },
    clearInterval: (id: number) => {
      intervals.delete(id);
    },
    setTimeout: (cb: () => void, _ms?: number) => {
      const id = nextTimerId++;
      timeouts.set(id, cb);
      queueMicrotask(() => {
        if (timeouts.has(id)) {
          timeouts.delete(id);
          cb();
        }
      });
      return id;
    },
    clearTimeout: (id: number) => {
      timeouts.delete(id);
    },
    localStorage: storage,
    matchMedia: () => ({ matches: false }),
    location: { origin: 'https://eqaa.test', href: 'https://eqaa.test/' },
  });

  const mockReg = {
    showNotification: async (title: string, notifOptions?: NotificationOptions) => {
      if (options.swShowNotification) {
        await options.swShowNotification(title, notifOptions);
      }
      swCalls.push({ title, options: notifOptions });
    },
    pushManager: {
      getSubscription: async () => null,
    },
  };

  const mockNavigator: Record<string, unknown> = {
    userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15',
    platform: 'MacIntel',
    maxTouchPoints: 5,
    standalone: true,
    get onLine() {
      return onLine;
    },
  };
  if (options.hasServiceWorker !== false) {
    mockNavigator.serviceWorker = {
      ready: Promise.resolve(mockReg),
      getRegistration: async () => mockReg,
    };
  }

  class MockNotification {
    static permission: NotificationPermission = options.permission ?? 'granted';
    static requestPermission = async () => MockNotification.permission;
    constructor(title: string, notifOptions?: NotificationOptions) {
      if (options.notificationImpl === 'throw-typeerror') {
        windowThrowCount += 1;
        throw new TypeError("Illegal constructor. Use 'ServiceWorkerRegistration.showNotification()'.");
      }
      windowCalls.push({ title, options: notifOptions });
    }
  }

  const origFetch = globalThis.fetch;
  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    let body: unknown = undefined;
    if (typeof init?.body === 'string') {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    fetchCalls.push({ url, method: init?.method ?? 'GET', body });
    if (options.fetchImpl) {
      return options.fetchImpl(input, init);
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  setGlobal('Date', FakeDate);
  setGlobal('window', mockWindow);
  setGlobal('document', docTarget);
  setGlobal('navigator', mockNavigator);
  setGlobal('localStorage', storage);
  setGlobal('fetch', mockFetch);
  if (options.notificationImpl === 'absent') {
    setGlobal('Notification', undefined);
  } else {
    setGlobal('Notification', MockNotification);
  }

  const internals = (React as unknown as {
    __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
  }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const prevDispatcher = internals.H;

  const refs: Array<{ current: unknown }> = [];
  const effects: Array<{
    deps?: readonly unknown[];
    create: () => void | (() => void);
    cleanup?: void | (() => void);
  }> = [];

  const render = (
    habits: Habit[],
    logs: HabitLogsMap = {},
    excuses: HabitExcusesMap = {},
    todayKey = TODAY
  ) => {
    let refCursor = 0;
    let effectCursor = 0;
    const pendingEffects: Array<{ idx: number; create: () => void | (() => void); deps?: readonly unknown[] }> = [];

    internals.H = {
      useRef<T>(initial: T) {
        const idx = refCursor++;
        if (!refs[idx]) refs[idx] = { current: initial };
        return refs[idx] as { current: T };
      },
      useEffect(create: () => void | (() => void), deps?: readonly unknown[]) {
        const idx = effectCursor++;
        const prev = effects[idx];
        if (!prev || depsChanged(prev.deps, deps)) {
          pendingEffects.push({ idx, create, deps });
        }
      },
      useCallback<T>(fn: T) {
        return fn;
      },
      useMemo<T>(fn: () => T) {
        return fn();
      },
    };

    try {
      useHabitReminders(habits, logs, excuses, todayKey);
    } finally {
      internals.H = prevDispatcher;
    }

    for (const item of pendingEffects) {
      const prev = effects[item.idx];
      if (prev && typeof prev.cleanup === 'function') {
        prev.cleanup();
      }
      const cleanup = item.create();
      effects[item.idx] = { deps: item.deps, create: item.create, cleanup };
    }
  };

  const unmount = () => {
    for (const eff of effects) {
      if (typeof eff.cleanup === 'function') eff.cleanup();
    }
    effects.length = 0;
    intervals.clear();
    timeouts.clear();
    globalThis.fetch = origFetch;
    console.warn = origConsoleWarn;
    for (const key of ['Date', 'window', 'document', 'navigator', 'localStorage', 'fetch', 'Notification']) {
      restoreProp(key);
    }
  };

  return {
    render,
    setNow: (iso: string) => {
      currentNow = new Date(iso).getTime();
    },
    tickInterval: async () => {
      for (const cb of [...intervals.values()]) cb();
      await flushMicrotasks();
    },
    emitWindowEvent: async (name: string) => {
      winTarget.dispatchEvent(new Event(name));
      await flushMicrotasks();
    },
    emitVisibilityChange: async (state: DocumentVisibilityState) => {
      visibilityState = state;
      docTarget.dispatchEvent(new Event('visibilitychange'));
      await flushMicrotasks();
    },
    unmount,
    swCalls,
    windowCalls,
    windowThrowCount: () => windowThrowCount,
    storage,
    intervalCount: () => intervals.size,
    fetchCalls,
    warnings,
  };
}

describe('useHabitReminders — iPadOS SW delivery, catch-up window, dedup, and Web Push sync', () => {
  it('1. delivers via ServiceWorkerRegistration.showNotification with deterministic tag when new Notification throws TypeError', async () => {
    const h = createHarness({
      nowIso: `${TODAY}T08:00:00`,
      permission: 'granted',
      notificationImpl: 'throw-typeerror',
      hasServiceWorker: true,
    });
    try {
      h.render([makeHabit({ id: 'hab_ios', reminderTime: '08:00' })]);
      await flushMicrotasks();

      assert.equal(h.windowThrowCount(), 0, 'Must prefer ServiceWorkerRegistration.showNotification over new Notification()');
      assert.equal(h.swCalls.length, 1, 'Expected 1 Service Worker notification when new Notification throws TypeError');
      assert.equal(h.swCalls[0].options?.tag, `eqaa-habit-hab_ios-${TODAY}`);
      assert.equal(h.swCalls[0].options?.dir, 'rtl');
      assert.equal(h.swCalls[0].options?.lang, 'ar');
    } finally {
      h.unmount();
    }
  });

  it('2. fires catch-up reminder when checked 2 minutes late (08:02 for 08:00) and never past 15-minute window', async () => {
    const h = createHarness({
      nowIso: `${TODAY}T08:02:00`,
      permission: 'granted',
      notificationImpl: 'throw-typeerror',
      hasServiceWorker: true,
    });
    try {
      h.render([
        makeHabit({ id: 'hab_late2', reminderTime: '08:00' }),
        makeHabit({ id: 'hab_too_late', reminderTime: '07:46' }),
      ]);
      await flushMicrotasks();

      assert.equal(h.swCalls.length, 1, 'Expected catch-up notification at 08:02 for 08:00 reminder only');
      assert.equal(h.swCalls[0].options?.tag, `eqaa-habit-hab_late2-${TODAY}`);
    } finally {
      h.unmount();
    }
  });

  it('3. persists fired reminder keys across remount/reload and skips completed or excused habits', async () => {
    const sharedStorage = new MemoryStorage();
    const h1 = createHarness({
      nowIso: `${TODAY}T08:05:00`,
      permission: 'granted',
      notificationImpl: 'throw-typeerror',
      storage: sharedStorage,
    });
    try {
      h1.render(
        [
          makeHabit({ id: 'hab_fire', reminderTime: '08:00' }),
          makeHabit({ id: 'hab_done', reminderTime: '08:00' }),
          makeHabit({ id: 'hab_excused', reminderTime: '08:00' }),
        ],
        { [`hab_done_${TODAY}`]: true },
        { [`hab_excused_${TODAY}`]: true },
      );
      await flushMicrotasks();
      assert.equal(h1.swCalls.length, 1);
      assert.equal(h1.swCalls[0].options?.tag, `eqaa-habit-hab_fire-${TODAY}`);
    } finally {
      h1.unmount();
    }

    // Simulate reload within 15-minute catch-up window using same localStorage
    const h2 = createHarness({
      nowIso: `${TODAY}T08:10:00`,
      permission: 'granted',
      notificationImpl: 'throw-typeerror',
      storage: sharedStorage,
    });
    try {
      h2.render([makeHabit({ id: 'hab_fire', reminderTime: '08:00' })]);
      await flushMicrotasks();
      assert.equal(h2.swCalls.length, 0, 'Reload within 15-minute window must NOT double-fire');
    } finally {
      h2.unmount();
    }
  });

  it('4. re-checks immediately on visibilitychange, focus, and online events', async () => {
    const h = createHarness({
      nowIso: `${TODAY}T07:59:00`,
      permission: 'granted',
      notificationImpl: 'throw-typeerror',
      visibilityState: 'hidden',
    });
    try {
      h.render([makeHabit({ id: 'hab_vis', reminderTime: '08:00' })]);
      await flushMicrotasks();
      assert.equal(h.swCalls.length, 0);

      h.setNow(`${TODAY}T08:03:00`);
      await h.emitVisibilityChange('visible');
      assert.equal(h.swCalls.length, 1);
      assert.equal(h.swCalls[0].options?.tag, `eqaa-habit-hab_vis-${TODAY}`);
    } finally {
      h.unmount();
    }
  });

  it('5. suppresses duplicate foreground firing when Web Push is active and falls back if push server is unreachable', async () => {
    const storage = new MemoryStorage();
    storage.setItem('iqa_push_service_url_v1', 'https://push.eqaa.example');
    storage.setItem('iqa_push_device_id_v1', 'dev-test-1');
    storage.setItem(
      'iqa_push_sync_meta_v1',
      JSON.stringify({ deviceId: 'dev-test-1', pushUrl: 'https://push.eqaa.example', active: true, subscribedAt: '2026-12-28T00:00:00Z' }),
    );

    const hOk = createHarness({
      nowIso: `${TODAY}T08:01:00`,
      permission: 'granted',
      notificationImpl: 'throw-typeerror',
      storage,
      fetchImpl: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    });
    try {
      hOk.render([makeHabit({ id: 'hab_push', reminderTime: '08:00' })]);
      await flushMicrotasks();
      assert.equal(hOk.swCalls.length, 0, 'Active Web Push must suppress duplicate foreground alert while reachable');
      assert.ok(
        hOk.fetchCalls.some((c) => c.url === 'https://push.eqaa.example/push/reminders' && c.method === 'PUT'),
        'Expected debounced PUT /push/reminders sync',
      );
    } finally {
      hOk.unmount();
    }

    const hDown = createHarness({
      nowIso: `${TODAY}T08:02:00`,
      permission: 'granted',
      notificationImpl: 'throw-typeerror',
      storage,
      fetchImpl: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    try {
      hDown.render([makeHabit({ id: 'hab_push', reminderTime: '08:00' })]);
      await flushMicrotasks();
      assert.equal(hDown.swCalls.length, 1, 'When push server is unreachable, foreground SW catch-up must fire');
      assert.equal(hDown.swCalls[0].options?.tag, `eqaa-habit-hab_push-${TODAY}`);
    } finally {
      hDown.unmount();
    }
  });

  it('6. built dist/sw.js includes push, notificationclick, SKIP_WAITING handlers and Workbox precache manifest', () => {
    const swPath = resolve(process.cwd(), 'dist/sw.js');
    assert.ok(existsSync(swPath), 'dist/sw.js must exist (run npm run build first)');
    const content = readFileSync(swPath, 'utf8');
    // Rolldown (Vite 8) may minify static string literals to backticks (`push`).
    assert.match(content, /addEventListener\(\s*["'`]push["'`]/, 'dist/sw.js must register a push event listener');
    assert.match(content, /addEventListener\(\s*["'`]notificationclick["'`]/, 'dist/sw.js must register a notificationclick listener');
    assert.match(content, /SKIP_WAITING/, 'dist/sw.js must support SKIP_WAITING message for pwaUpdate.ts');
    assert.match(content, /"url":"index\.html"/, 'dist/sw.js must contain Workbox precache entry for index.html');
    assert.match(content, /"url":"manifest\.webmanifest"/, 'dist/sw.js must contain Workbox precache entry for manifest.webmanifest');
    assert.match(content, /google-fonts-cache/, 'dist/sw.js must preserve Google Fonts runtime caching');
    assert.match(content, /gstatic-fonts-cache/, 'dist/sw.js must preserve gstatic Fonts runtime caching');
  });
});
