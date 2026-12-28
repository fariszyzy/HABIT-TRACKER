"""
Playwright real-engine verification for Wave 2 Track 2B (Items 10 & 11):
- Item 10: iPadOS Safari (WebKit) & Chromium touch AMBOSS popup reliability
- Item 11: Global extra-field / hint button visibility filter (Filter popover + Settings + IO)

Usage:
  python scripts/verify_amboss_filter.py --mode baseline
  python scripts/verify_amboss_filter.py --mode verify
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from typing import Any

from playwright.sync_api import Browser, BrowserContext, Page, Route, sync_playwright


REPO_ROOT = Path(__file__).resolve().parent.parent

FAKE_CRED_B64 = base64.b64encode(
    json.dumps(
        {
            "anonId": "pw-anon-test-0001",
            "userId": "pw-user-test-0001",
            "token": "pw-synthetic-token-never-real",
        }
    ).encode("utf-8")
).decode("ascii")

SNIPPET_HTML = f'<script id="amboss-snippet" data-addon="{FAKE_CRED_B64}"></script>'

IO_SVG = """<svg xmlns="http://www.w3.org/2000/svg" width="800" height="520" viewBox="0 0 800 520">
  <rect width="800" height="520" fill="#FAF8F4"/>
  <rect x="60" y="100" width="220" height="100" rx="12" fill="#E0F2FE" stroke="#0284C7" stroke-width="2"/>
  <text x="170" y="155" text-anchor="middle" font-family="system-ui" font-size="22" fill="#0C4A6E">Left Atrium</text>
</svg>"""

MOCK_PHRASES = [
    {
        "term": "myocardial infarction",
        "pg_id": "pg-mi-1",
        "lc_id": "art-mi",
        "lc_title": "Myocardial infarction",
        "ankerlink_id": "sec-1",
        "is_detail_visible": True,
        "section_title": "Overview",
    },
    {
        "term": "heart failure",
        "pg_id": "pg-hf-1",
        "lc_id": "art-hf",
        "lc_title": "Heart failure",
        "ankerlink_id": "sec-2",
        "is_detail_visible": True,
        "section_title": "Overview",
    },
    {
        "term": "pulmonary edema",
        "pg_id": "pg-pe-1",
        "lc_id": "art-pe",
        "lc_title": "Pulmonary edema",
        "ankerlink_id": "sec-3",
        "is_detail_visible": True,
        "section_title": "Overview",
    },
]

MOCK_DEFINITIONS = {
    "pg-mi-1": {
        "eid": "pg-mi-1",
        "title": "Myocardial infarction",
        "synonyms": ["MI", "Heart attack"],
        "abstract": "<p>Ischemic necrosis of myocardial tissue due to acute coronary artery occlusion.</p>",
        "translation": None,
        "destinations": [
            {
                "label": "Myocardial infarction",
                "articleEid": "art-mi",
                "anchor": "sec-1",
                "publicUrl": "https://next.amboss.com/us/article/art-mi#sec-1",
            }
        ],
        "media": [],
    },
    "pg-hf-1": {
        "eid": "pg-hf-1",
        "title": "Heart failure",
        "synonyms": ["HF", "CHF"],
        "abstract": "<p>Clinical syndrome caused by impaired ventricular filling or ejection.</p>",
        "translation": None,
        "destinations": [
            {
                "label": "Heart failure",
                "articleEid": "art-hf",
                "anchor": "sec-2",
                "publicUrl": "https://next.amboss.com/us/article/art-hf#sec-2",
            }
        ],
        "media": [],
    },
    "pg-pe-1": {
        "eid": "pg-pe-1",
        "title": "Pulmonary edema",
        "synonyms": ["Alveolar edema"],
        "abstract": "<p>Accumulation of fluid in the pulmonary interstitium and alveoli.</p>",
        "translation": None,
        "destinations": [
            {
                "label": "Pulmonary edema",
                "articleEid": "art-pe",
                "anchor": "sec-3",
                "publicUrl": "https://next.amboss.com/us/article/art-pe#sec-3",
            }
        ],
        "media": [],
    },
}


def find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def wait_for_server(url: str, timeout_s: float = 15.0) -> None:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=2) as resp:
                if resp.status < 500:
                    return
        except Exception:
            time.sleep(0.2)
    raise RuntimeError(f"Preview server did not start at {url} within {timeout_s}s")


def start_preview_server(port: int) -> subprocess.Popen[str]:
    vite_js = REPO_ROOT / "node_modules" / "vite" / "bin" / "vite.js"
    node_bin = "node"
    proc = subprocess.Popen(
        [node_bin, str(vite_js), "preview", "--host", "127.0.0.1", "--port", str(port), "--strictPort"],
        cwd=str(REPO_ROOT),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    wait_for_server(f"http://127.0.0.1:{port}/")
    return proc


def install_amboss_routes(context: BrowserContext) -> None:
    cors_headers = {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Amboss-App, X-Amboss-Anon-Id",
    }

    def handle_amboss(route: Route) -> None:
        req = route.request
        if req.method == "OPTIONS":
            route.fulfill(status=204, headers=cors_headers, body="")
            return
        url = req.url
        if "v1/anki/mobile" in url:
            body_text = req.post_data or ""
            lower = body_text.lower()
            matched = [p for p in MOCK_PHRASES if p["term"].lower() in lower]
            route.fulfill(
                status=200,
                headers={**cors_headers, "Content-Type": "application/json"},
                body=json.dumps({"results": matched}),
            )
            return
        if "content-gateway" in url:
            try:
                payload = json.loads(req.post_data or "{}")
            except Exception:
                payload = {}
            eid = ((payload.get("variables") or {}).get("eid")) or ""
            pg = MOCK_DEFINITIONS.get(eid)
            route.fulfill(
                status=200,
                headers={**cors_headers, "Content-Type": "application/json"},
                body=json.dumps({"data": {"phraseGroup": pg}}),
            )
            return
        route.abort()

    def handle_external(route: Route) -> None:
        url = route.request.url
        if url.startswith("http://127.0.0.1:") or url.startswith("blob:") or url.startswith("data:"):
            route.continue_()
        else:
            route.abort()

    context.route("**/*", handle_external)
    context.route("https://*.amboss.com/**", handle_amboss)


SEED_JS = r"""
async ({ snippetHtml, ioSvg }) => {
  const openDb = () => new Promise((resolve, reject) => {
    const req = indexedDB.open('habit-tracker-anki', 2);
    const stores = [
      'cards', 'notes', 'decks', 'models', 'collections', 'settings', 'specialties',
      'cardPreferences', 'reviews', 'queue', 'progress', 'daily', 'noteEdits',
      'media', 'libraryMedia', 'libraryBlobs'
    ];
    req.onupgradeneeded = () => {
      for (const s of stores) {
        if (!req.result.objectStoreNames.contains(s)) {
          req.result.createObjectStore(s, { keyPath: 'key' });
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  const db = await openDb();
  const profileId = 'pw-profile';
  const nowIso = new Date().toISOString();

  const models = [
    {
      name: 'AnKingOverhaul',
      id: 910001,
      fields: ['Text', 'Extra', 'One by one', 'First Aid', 'Pathoma', 'Boards and Beyond', 'Lecture Notes', 'Sketchy 2', 'Bootcamp', 'Custom Pearl'],
      templates: {
        Cloze: { Front: '{{cloze:Text}}', Back: '{{cloze:Text}}<br>{{Extra}}' + snippetHtml }
      },
      css: '.cloze{font-weight:700;color:#2563eb}.extra{margin-top:10px;font-size:15px}'
    },
    {
      name: 'IO-one by one (AnKing Step Deck / AnKingMed)',
      id: 910002,
      fields: ['Image', 'Header', 'Extra', 'Personal Notes', 'Missed Questions', 'I0', 'ankihub_id'],
      templates: {
        Card: { Front: '{{Image}}', Back: '{{Extra}}' + snippetHtml }
      },
      css: '.ht-io-header{font-weight:700}'
    }
  ];

  const decks = [
    { id: 101, name: 'PW Deck', config: { maxTaken: 60 }, stats: {} }
  ];

  const notes = [
    {
      noteId: 1001,
      modelName: 'AnKingOverhaul',
      tags: ['pw', 'card1'],
      mod: 1700000001,
      fields: {
        Text: {
          value: 'Acute {{c1::MI}} and {{c1::HF}} cause myocardial infarction with heart failure and pulmonary edema.',
          order: 0
        },
        Extra: {
          value: 'Evaluate myocardial infarction and heart failure promptly.',
          order: 1
        },
        'One by one': { value: '', order: 2 },
        'First Aid': { value: 'First Aid Cardiology pearl.', order: 3 },
        Pathoma: { value: 'Pathoma ischemia notes.', order: 4 },
        'Boards and Beyond': { value: 'BnB coronary physiology.', order: 5 },
        'Lecture Notes': { value: 'Lecture Notes for card 1.', order: 6 },
        'Sketchy 2': { value: 'Sketchy 2 card 1 summary.', order: 7 },
        Bootcamp: { value: 'Bootcamp checklist for heart failure.', order: 8 },
        'Custom Pearl': { value: 'Custom field pearl.', order: 9 }
      }
    },
    {
      noteId: 1002,
      modelName: 'AnKingOverhaul',
      tags: ['pw', 'card2'],
      mod: 1700000002,
      fields: {
        Text: {
          value: 'Card two discusses {{c1::shock}} and heart failure.',
          order: 0
        },
        Extra: {
          value: 'Monitor perfusion in heart failure.',
          order: 1
        },
        'One by one': { value: '', order: 2 },
        'First Aid': { value: 'First Aid card 2 note.', order: 3 },
        Pathoma: { value: '', order: 4 },
        'Boards and Beyond': { value: '', order: 5 },
        'Lecture Notes': { value: 'Lecture Notes for card 2.', order: 6 },
        'Sketchy 2': { value: 'Sketchy 2 card 2 summary.', order: 7 },
        Bootcamp: { value: 'Bootcamp card 2 checklist.', order: 8 },
        'Custom Pearl': { value: '', order: 9 }
      }
    },
    {
      noteId: 1003,
      modelName: 'IO-one by one (AnKing Step Deck / AnKingMed)',
      tags: ['pw', 'io'],
      mod: 1700000003,
      fields: {
        Image: { value: '<img src="pw_io.svg">', order: 0 },
        Header: { value: 'IO Card — Identify Chamber', order: 1 },
        Extra: { value: 'Fluid overload causes pulmonary edema and heart failure.', order: 2 },
        'Personal Notes': { value: 'Personal note for IO.', order: 3 },
        'Missed Questions': { value: 'Missed Q note for IO.', order: 4 },
        I0: { value: '[[rect0::60,100,220,100]]', order: 5 },
        ankihub_id: { value: 'pw-io-001', order: 6 }
      }
    },
    {
      noteId: 1004,
      modelName: 'AnKingOverhaul',
      tags: ['pw', 'tall'],
      mod: 1700000004,
      fields: {
        Text: {
          value: 'Tall card testing iframe scroll with {{c1::MI}} and myocardial infarction.' + ('<p>Filler clinical line for internal iframe scroll testing.</p>'.repeat(65)) + '<p>Bottom marker: heart failure.</p>',
          order: 0
        },
        Extra: { value: 'Extra on tall card.', order: 1 },
        'One by one': { value: '', order: 2 },
        'First Aid': { value: '', order: 3 },
        Pathoma: { value: '', order: 4 },
        'Boards and Beyond': { value: '', order: 5 },
        'Lecture Notes': { value: '', order: 6 },
        'Sketchy 2': { value: '', order: 7 },
        Bootcamp: { value: '', order: 8 },
        'Custom Pearl': { value: '', order: 9 }
      }
    }
  ];

  const cards = [
    {
      cardId: 2001, note: 1001, deckName: 'PW Deck', modelName: 'AnKingOverhaul', ord: 0, mod: 1700000001,
      queue: 2, due: 0, dueOffset: 0, lapses: 0, interval: 1, observedAt: nowIso,
      question: '<div id="text">Acute <span class="cloze">[...]</span><span class="cloze">[...]</span> myocardial infarction with heart failure and pulmonary edema.</div>',
      answer: '<div id="text">Acute <span class="cloze">MI</span><span class="cloze">HF</span> myocardial infarction with heart failure and pulmonary edema.</div>'
    },
    {
      cardId: 2002, note: 1002, deckName: 'PW Deck', modelName: 'AnKingOverhaul', ord: 0, mod: 1700000002,
      queue: 2, due: 0, dueOffset: 0, lapses: 0, interval: 1, observedAt: nowIso,
      question: '<div id="text">Card two discusses <span class="cloze">[...]</span> and heart failure.</div>',
      answer: '<div id="text">Card two discusses <span class="cloze">shock</span> and heart failure.</div>'
    },
    {
      cardId: 2003, note: 1003, deckName: 'PW Deck', modelName: 'IO-one by one (AnKing Step Deck / AnKingMed)', ord: 0, mod: 1700000003,
      queue: 2, due: 0, dueOffset: 0, lapses: 0, interval: 1, observedAt: nowIso,
      question: '<img src="pw_io.svg">',
      answer: '<div>Fluid overload causes pulmonary edema and heart failure.</div>'
    },
    {
      cardId: 2004, note: 1004, deckName: 'PW Deck', modelName: 'AnKingOverhaul', ord: 0, mod: 1700000004,
      queue: 2, due: 0, dueOffset: 0, lapses: 0, interval: 1, observedAt: nowIso,
      question: '<div id="text">Tall card testing iframe scroll with <span class="cloze">[...]</span> and myocardial infarction.' + ('<p>Filler clinical line for internal iframe scroll testing.</p>'.repeat(65)) + '<p>Bottom marker: heart failure.</p></div>',
      answer: '<div id="text">Tall card testing iframe scroll with <span class="cloze">MI</span> and myocardial infarction.' + ('<p>Filler clinical line for internal iframe scroll testing.</p>'.repeat(65)) + '<p>Bottom marker: heart failure.</p></div>'
    }
  ];

  const svgBytes = new TextEncoder().encode(ioSvg);
  const hashBuf = await crypto.subtle.digest('SHA-256', svgBytes);
  const hash = Array.from(new Uint8Array(hashBuf)).map(b => b.toString(16).padStart(2, '0')).join('');

  const tx = db.transaction(['cards', 'notes', 'decks', 'models', 'collections', 'settings', 'libraryMedia', 'libraryBlobs'], 'readwrite');
  for (const s of ['cards', 'notes', 'decks', 'models', 'collections', 'settings', 'libraryMedia', 'libraryBlobs']) {
    tx.objectStore(s).clear();
  }
  for (const m of models) tx.objectStore('models').put({ key: [profileId, m.name], value: m });
  for (const d of decks) tx.objectStore('decks').put({ key: [profileId, d.id], value: d });
  for (const n of notes) tx.objectStore('notes').put({ key: [profileId, n.noteId], value: n });
  for (const c of cards) tx.objectStore('cards').put({ key: [profileId, c.cardId], value: c });

  tx.objectStore('collections').put({
    key: profileId,
    value: {
      profileId,
      collectionId: 'pw-col',
      deltaCursor: 0,
      profileName: 'PW Test Profile',
      snapshotId: 'pw-snap-1',
      capturedAt: nowIso,
      lastSyncTimestamp: nowIso,
      cursor: 'pw-snap-1',
      reviewedToday: 0,
      selection: { deck: '', subdecks: true, horizon: 'whole' }
    }
  });
  tx.objectStore('settings').put({ key: 'profile', value: profileId });
  tx.objectStore('settings').put({ key: [profileId, 'review'], value: { deck: '', subdecks: true, horizon: 'whole' } });
  tx.objectStore('settings').put({
    key: [profileId, 'amboss-settings'],
    value: { enabled: true, showOnQuestion: true, highlightColor: '#0fcad4' }
  });
  tx.objectStore('settings').put({
    key: 'connection',
    value: {
      url: 'https://desktop-omrjqs4.tail0fc5bf.ts.net:9443',
      autoSyncOnOpen: false,
      dailyCardGoal: 100,
      rememberBridgeToken: true,
      showRatingIntervals: true,
      hiddenResourceFields: []
    }
  });
  tx.objectStore('libraryMedia').put({
    key: [profileId, 'pw_io.svg'],
    value: { hash, mime: 'image/svg+xml', size: svgBytes.byteLength }
  });
  tx.objectStore('libraryBlobs').put({
    key: hash,
    value: svgBytes.buffer
  });

  await new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('tx error'));
    tx.onabort = () => reject(tx.error || new Error('tx abort'));
  });
  db.close();
}
"""


def open_anki_tab(page: Page) -> None:
    page.locator("nav.eq-nav button", has_text="أنكي").click()
    page.wait_for_selector('[data-testid="anki-flashcard-stage"]', timeout=15000)


def get_main_frame_and_marker(page: Page, term: str):
    iframe_el = page.locator("iframe[title='محتوى بطاقة أنكي']").first
    iframe_el.wait_for(state="visible", timeout=10000)
    frame_loc = page.frame_locator("iframe[title='محتوى بطاقة أنكي']").first
    marker = frame_loc.locator(f'.ht-amboss-marker[data-ht-amboss-term="{term}"]').first
    marker.wait_for(state="visible", timeout=10000)
    return iframe_el, frame_loc, marker


def dispatch_touch_sequence(page: Page, frame_index: int, term: str, dx: float, dy: float) -> None:
    """Dispatches synthetic touch + pointer touch drag/roll events via parent page into same-origin iframe."""
    page.evaluate(
        """({ frameIndex, term, dx, dy }) => {
          const iframe = document.querySelectorAll("iframe[title='محتوى بطاقة أنكي']")[frameIndex];
          if (!iframe || !iframe.contentDocument) throw new Error('iframe not ready');
          const doc = iframe.contentDocument;
          const el = doc.querySelector(`.ht-amboss-marker[data-ht-amboss-term="${term}"]`);
          if (!el) throw new Error('marker not found: ' + term);
          const rect = el.getBoundingClientRect();
          const x = rect.left + rect.width / 2;
          const y = rect.top + rect.height / 2;
          const makeTouchEvent = (type, tx, ty, active) => {
            const ev = new Event(type, { bubbles: true, cancelable: true });
            const pt = { identifier: 7, target: el, clientX: tx, clientY: ty, pageX: tx, pageY: ty, screenX: tx, screenY: ty };
            Object.defineProperty(ev, 'touches', { value: active ? [pt] : [] });
            Object.defineProperty(ev, 'targetTouches', { value: active ? [pt] : [] });
            Object.defineProperty(ev, 'changedTouches', { value: [pt] });
            return ev;
          };
          el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', clientX: x, clientY: y }));
          el.dispatchEvent(makeTouchEvent('touchstart', x, y, true));
          el.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', clientX: x + dx, clientY: y + dy }));
          el.dispatchEvent(makeTouchEvent('touchmove', x + dx, y + dy, true));
          el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', clientX: x + dx, clientY: y + dy }));
          el.dispatchEvent(makeTouchEvent('touchend', x + dx, y + dy, false));
        }""",
        {"frameIndex": frame_index, "term": term, "dx": dx, "dy": dy},
    )


def check_viewport_bounds(page: Page, vw: int, vh: int) -> tuple[bool, str]:
    pop = page.locator('[data-testid="anki-amboss-popover"]')
    if not pop.is_visible():
        return False, "popover not visible"
    box = pop.bounding_box()
    if not box:
        return False, "missing bounding_box"
    left, top, right, bottom = box["x"], box["y"], box["x"] + box["width"], box["y"] + box["height"]
    ok = left >= -0.5 and top >= -0.5 and right <= vw + 0.5 and bottom <= vh + 0.5
    return ok, f"rect=({left:.1f},{top:.1f},{right:.1f},{bottom:.1f}) vp=({vw},{vh})"


def run_suite_for_viewport(browser: Browser, engine_name: str, base_url: str, vw: int, vh: int, mode: str) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    expected_layout = "sheet" if vw < 640 else "floating"
    context = browser.new_context(
        viewport={"width": vw, "height": vh},
        has_touch=True,
        is_mobile=True,
        device_scale_factor=2,
        locale="ar",
        service_workers="block",
    )
    install_amboss_routes(context)
    page = context.new_page()
    page.set_default_timeout(10000)
    console_errors: list[str] = []
    page.on("pageerror", lambda err: console_errors.append(str(err)))
    page.on("console", lambda msg: print(f"    [console:{msg.type}] {msg.text[:240]}", flush=True) if msg.type == "error" and "Blocked script execution in 'about:srcdoc'" not in msg.text else None)

    def record(name: str, ok: bool, detail: str) -> None:
        status = "PASS" if ok else "FAIL"
        print(f"  [{status}] {engine_name:8s} {vw}x{vh} {name} | {detail}", flush=True)
        results.append({"engine": engine_name, "vp": f"{vw}x{vh}", "check": name, "ok": ok, "detail": detail})

    print(f"--> Running {engine_name} {vw}x{vh} ({mode})", flush=True)

    try:
        print("  step: goto", flush=True)
        page.goto(base_url, wait_until="domcontentloaded")
        print("  step: seed", flush=True)
        page.evaluate(SEED_JS, {"snippetHtml": SNIPPET_HTML, "ioSvg": IO_SVG})
        print("  step: reload", flush=True)
        page.reload(wait_until="domcontentloaded")
        print("  step: open_anki_tab", flush=True)
        open_anki_tab(page)

        # Wait for AMBOSS highlights AND parent-DOM overlay hitboxes on Card 1 front
        print("  step: wait_marker", flush=True)
        iframe_el, frame_loc, mi_marker = get_main_frame_and_marker(page, "myocardial infarction")
        mi_hit = page.locator('[data-testid="anki-amboss-hit"][data-ht-amboss-term="myocardial infarction"]').first
        mi_hit.wait_for(state="visible", timeout=10000)

        # --- Check S: Sandbox remains script-free (no allow-scripts) ---
        sandbox_attr = iframe_el.get_attribute("sandbox") or ""
        record(
            "S_iframe_sandbox_no_scripts",
            "allow-same-origin" in sandbox_attr and "allow-scripts" not in sandbox_attr,
            f"sandbox={sandbox_attr!r}",
        )

        # --- Check A0: Suppress ALL iframe-internal JS events (real iPadOS Safari SandboxScripts simulation) ---
        page.evaluate(
            """() => {
              const iframe = document.querySelector("iframe[title='محتوى بطاقة أنكي']");
              if (!iframe || !iframe.contentDocument) throw new Error('iframe not ready');
              const doc = iframe.contentDocument;
              for (const ev of ['click', 'touchstart', 'touchend', 'pointerdown', 'pointerup', 'mousedown', 'mouseup']) {
                doc.addEventListener(ev, e => { e.stopImmediatePropagation(); }, true);
              }
            }"""
        )

        print("  step: tap_parent_hit", flush=True)

        # --- Check A: Tap parent-DOM overlay button, wait 550ms, verify pinned & NOT self-dismissed ---
        mi_hit.tap()
        if expected_layout == "sheet" and mode == "verify":
            # Also fire an explicit delayed ghost click (120ms) on the newly mounted backdrop
            # to prove the >=450ms openedAtRef grace guard blocks WebKit compatibility clicks.
            page.wait_for_timeout(120)
            page.evaluate(
                """() => {
                  const bd = document.querySelector('[data-testid="anki-amboss-backdrop"]');
                  if (bd) {
                    bd.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch' }));
                    bd.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
                  }
                }"""
            )
            page.wait_for_timeout(450)
        else:
            page.wait_for_timeout(550)
        pop = page.locator('[data-testid="anki-amboss-popover"]')
        vis = pop.is_visible()
        layout = pop.get_attribute("data-amboss-layout") if vis else None
        pinned = pop.get_attribute("data-amboss-pinned") if vis else None
        sel_state = page.evaluate(
            """() => {
              const iframe = document.querySelector("iframe[title='محتوى بطاقة أنكي']");
              return {
                parentSel: String(window.getSelection ? window.getSelection() : ''),
                iframeSel: String(iframe && iframe.contentWindow && iframe.contentWindow.getSelection ? iframe.contentWindow.getSelection() : ''),
              };
            }"""
        )
        record(
            "A_tap_stays_open_550ms",
            bool(vis and layout == expected_layout and pinned == "true"),
            f"visible={vis}, layout={layout} (expected {expected_layout}), pinned={pinned}, iframe_js_suppressed=True",
        )
        record(
            "A1_no_text_selection_on_tap",
            sel_state["parentSel"] == "" and sel_state["iframeSel"] == "",
            f"parentSel={sel_state['parentSel']!r}, iframeSel={sel_state['iframeSel']!r}",
        )

        # --- Check B: Popover strictly within viewport bounds ---
        if vis:
            if mode == "verify" and engine_name == "webkit":
                out_dir = Path(os.environ.get("PW_SHOT_DIR", ""))
                if os.environ.get("PW_SHOT_DIR"):
                    out_dir.mkdir(parents=True, exist_ok=True)
                    page.screenshot(path=str(out_dir / f"amboss_{vw}x{vh}.png"))
            b_ok, b_detail = check_viewport_bounds(page, vw, vh)
            record("B_viewport_bounds", b_ok, b_detail)

            # --- Check C: Tap inside popover keeps it open ---
            box = pop.bounding_box()
            assert box is not None
            page.touchscreen.tap(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
            page.wait_for_timeout(300)
            still_vis = pop.is_visible()
            record("C_tap_inside_keeps_open", still_vis, f"visible={still_vis}")

            # --- Check D: Tap outside after >500ms closes ---
            page.wait_for_timeout(350)
            if expected_layout == "sheet":
                backdrop = page.locator('[data-testid="anki-amboss-backdrop"]')
                if backdrop.is_visible():
                    bbox = backdrop.bounding_box()
                    assert bbox is not None
                    page.touchscreen.tap(bbox["x"] + bbox["width"] / 2, bbox["y"] + 200)
            else:
                page.touchscreen.tap(20, 420)
            page.wait_for_timeout(250)
            closed = not pop.is_visible()
            record("D_tap_outside_closes", closed, f"closed={closed}")
        else:
            record("B_viewport_bounds", False, "skipped because popover self-dismissed in A")
            record("C_tap_inside_keeps_open", False, "skipped because popover self-dismissed in A")
            record("D_tap_outside_closes", False, "skipped because popover self-dismissed in A")

        # --- Check E: Same parent-DOM button toggles closed (after grace) & switches cleanly to another button ---
        mi_hit.tap()
        page.wait_for_timeout(550)
        opened_again = pop.is_visible()
        if opened_again and expected_layout == "floating":
            mi_hit.tap()
            page.wait_for_timeout(250)
            toggled_closed = not pop.is_visible()
            # Now reopen MI and switch to heart failure
            mi_hit.tap()
            page.wait_for_timeout(550)
            hf_hit = page.locator('[data-testid="anki-amboss-hit"][data-ht-amboss-term="heart failure"]').first
            hf_hit.tap()
            page.wait_for_timeout(550)
            hf_text = pop.inner_text() if pop.is_visible() else ""
            switched = pop.is_visible() and "Heart failure" in hf_text
            record("E_same_toggle_and_switch", toggled_closed and switched, f"toggled_closed={toggled_closed}, switched={switched}")
            # Close popover
            page.locator('[data-testid="anki-amboss-popover-close"]').tap()
            page.wait_for_timeout(200)
        elif opened_again and expected_layout == "sheet":
            # In sheet mode backdrop covers iframe, so verify close button and reopen HF
            page.locator('[data-testid="anki-amboss-popover-close"]').tap()
            page.wait_for_timeout(200)
            hf_hit = page.locator('[data-testid="anki-amboss-hit"][data-ht-amboss-term="heart failure"]').first
            hf_hit.tap()
            page.wait_for_timeout(550)
            hf_text = pop.inner_text() if pop.is_visible() else ""
            switched = pop.is_visible() and "Heart failure" in hf_text
            record("E_sheet_reopen_different_term", switched, f"switched={switched}")
            if pop.is_visible():
                page.locator('[data-testid="anki-amboss-popover-close"]').tap()
                page.wait_for_timeout(200)
        else:
            record("E_same_toggle_and_switch", False, "could not open marker for toggle/switch check")

        # --- Check F: Drag >24px starting on parent-DOM overlay button must NOT open popover ---
        hbox = mi_hit.bounding_box()
        assert hbox is not None
        sx = hbox["x"] + hbox["width"] / 2
        sy = hbox["y"] + hbox["height"] / 2
        if engine_name == "chromium":
            # Playwright headless Chromium hangs on mouse.move(..., steps=4) when is_mobile=True;
            # use real CDP touchStart/touchMove/touchEnd events for an authentic touch drag check.
            cdp = context.new_cdp_session(page)
            cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": sx, "y": sy, "id": 1}]})
            for step in range(1, 5):
                cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": sx, "y": sy + step * 7, "id": 1}]})
            cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        else:
            page.mouse.move(sx, sy)
            page.mouse.down()
            page.mouse.move(sx, sy + 28, steps=4)
            page.mouse.up()
        page.wait_for_timeout(250)
        drag_stayed_closed = not pop.is_visible()
        # Also verify clicking/tapping the iframe span directly does NOT double-fire / bypass parent overlay
        page.evaluate(
            """() => {
              const iframe = document.querySelector("iframe[title='محتوى بطاقة أنكي']");
              const span = iframe?.contentDocument?.querySelector('.ht-amboss-marker[data-ht-amboss-term="myocardial infarction"]');
              if (span) span.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
            }"""
        )
        page.wait_for_timeout(200)
        iframe_click_noop = not pop.is_visible()
        record(
            "F_drag_no_open_and_iframe_no_dup",
            drag_stayed_closed and iframe_click_noop,
            f"drag_28px_closed={drag_stayed_closed}, iframe_click_noop={iframe_click_noop}",
        )
        if pop.is_visible():
            page.locator('[data-testid="anki-amboss-popover-close"]').tap()
            page.wait_for_timeout(200)

        # --- Check G: Tap AMBOSS parent-DOM button immediately next to revealed progressive Cloze ---
        cloze_hits = page.locator('[data-testid="anki-cloze-hit-0"]')
        cloze_hits_count = cloze_hits.count()
        if cloze_hits_count > 0:
            cloze_hits.first.tap()
            page.wait_for_timeout(400)
        # Ensure MI marker is clickable right next to revealed Cloze 0 & covered Cloze 1
        revealed_hit_still_overlays = page.locator('[data-testid="anki-cloze-hit-0"]').count()
        mi_hit = page.locator('[data-testid="anki-amboss-hit"][data-ht-amboss-term="myocardial infarction"]').first
        mi_hit.wait_for(state="visible", timeout=5000)
        mi_hit.tap()
        page.wait_for_timeout(550)
        g_ok = pop.is_visible() and "Myocardial infarction" in pop.inner_text()
        record(
            "G_marker_near_revealed_cloze",
            g_ok and (mode == "baseline" or revealed_hit_still_overlays == 0),
            f"opened={g_ok}, revealed_cloze_overlay_count={revealed_hit_still_overlays}",
        )
        if pop.is_visible():
            page.locator('[data-testid="anki-amboss-popover-close"]').tap()
            page.wait_for_timeout(200)

        # --- Check J: Item 11 Resource Filter across Cards + Reload Persistence ---
        # Reveal Card 1
        page.locator('[data-testid="anki-show-answer-btn"]').tap()
        page.wait_for_selector('[data-testid="anki-resource-tabs"]', timeout=10000)

        # Verify parent-DOM AMBOSS hitboxes exist in EXTRA and Bootcamp resource tab
        extra_card = page.locator('[data-testid="anki-extra-card"]')
        extra_hit = extra_card.locator('[data-testid="anki-amboss-hit"][data-ht-amboss-term="myocardial infarction"]').first
        extra_hit.wait_for(state="visible", timeout=10000)
        extra_hit.tap()
        page.wait_for_timeout(550)
        extra_ok = pop.is_visible() and "Myocardial infarction" in pop.inner_text()
        if pop.is_visible():
            page.locator('[data-testid="anki-amboss-popover-close"]').tap()
            page.wait_for_timeout(200)

        page.locator('[data-testid="anki-resource-tab-bootcamp"]').tap()
        page.wait_for_timeout(500)
        bc_hit = page.locator('[data-testid="anki-resource-tabs"] ~ *, [data-testid="anki-resource-panel"], aside[data-anki-side-scroll]').locator('[data-testid="anki-amboss-hit"][data-ht-amboss-term="heart failure"]').first
        # Query within the resource panel container directly
        bc_panel_hits = page.locator('[data-anki-side-scroll] [data-testid="anki-amboss-hit"][data-ht-amboss-term="heart failure"]')
        bc_hit = bc_panel_hits.last
        bc_hit.wait_for(state="visible", timeout=10000)
        bc_hit.tap()
        page.wait_for_timeout(550)
        bc_ok = pop.is_visible() and "Heart failure" in pop.inner_text()
        if pop.is_visible():
            page.locator('[data-testid="anki-amboss-popover-close"]').tap()
            page.wait_for_timeout(200)
        record(
            "J0_extra_and_bootcamp_parent_hits",
            extra_ok and bc_ok,
            f"extra_ok={extra_ok}, bootcamp_ok={bc_ok}",
        )

        # Capture before screenshot for verify mode
        has_ln_before = page.locator('[data-testid="anki-resource-tab-notes"]').is_visible()
        has_sk2_before = page.locator('[data-testid="anki-resource-tab-sketchy2"]').is_visible()
        has_bc_before = page.locator('[data-testid="anki-resource-tab-bootcamp"]').is_visible()

        filter_btn = page.locator('[data-testid="anki-filter-btn"]')
        filter_btn.tap()
        page.wait_for_selector('[data-testid="anki-filter-popover"]', timeout=5000)
        res_toggle = page.locator('[data-testid="anki-filter-resource-toggle"]')
        if res_toggle.count() == 0:
            record(
                "J_resource_filter_global_and_persist",
                False,
                f"filter section missing (before: LN={has_ln_before}, Sk2={has_sk2_before}, BC={has_bc_before})",
            )
            page.keyboard.press("Escape")
        else:
            res_toggle.tap()
            page.wait_for_selector('[data-testid="anki-filter-resource-list"]', timeout=5000)
            for fname in ["Lecture Notes", "Sketchy 2", "Bootcamp"]:
                cb = page.locator(f'[data-testid="anki-filter-resource-item-{fname}"] input[type="checkbox"]')
                cb.click()
            page.wait_for_timeout(250)
            badge_text = page.locator('[data-testid="anki-filter-resource-badge"]').inner_text()
            if mode == "verify" and engine_name == "webkit" and vw == 820 and os.environ.get("PW_SHOT_DIR"):
                out_dir = Path(os.environ["PW_SHOT_DIR"])
                out_dir.mkdir(parents=True, exist_ok=True)
                page.screenshot(path=str(out_dir / "filter_resources_820x1180.png"))
            page.keyboard.press("Escape")
            page.wait_for_timeout(200)

            c1_hidden = (
                page.locator('[data-testid="anki-resource-tab-notes"]').count() == 0
                and page.locator('[data-testid="anki-resource-tab-sketchy2"]').count() == 0
                and page.locator('[data-testid="anki-resource-tab-bootcamp"]').count() == 0
                and page.locator('[data-testid="anki-resource-tab-firstaid"]').count() == 1
            )

            # Skip to Card 2 and verify global hide applies
            page.locator('[data-testid="anki-skip-card"]').tap()
            page.wait_for_timeout(250)
            page.locator('[data-testid="anki-show-answer-btn"]').tap()
            page.wait_for_selector('[data-testid="anki-resource-tabs"]', timeout=10000)
            c2_hidden = (
                page.locator('[data-testid="anki-resource-tab-notes"]').count() == 0
                and page.locator('[data-testid="anki-resource-tab-sketchy2"]').count() == 0
                and page.locator('[data-testid="anki-resource-tab-bootcamp"]').count() == 0
                and page.locator('[data-testid="anki-resource-tab-firstaid"]').count() == 1
            )

            # Reload and verify persistence
            page.reload(wait_until="domcontentloaded")
            open_anki_tab(page)
            page.locator('[data-testid="anki-show-answer-btn"]').tap()
            page.wait_for_selector('[data-testid="anki-resource-tabs"]', timeout=10000)
            persisted = (
                page.locator('[data-testid="anki-resource-tab-notes"]').count() == 0
                and page.locator('[data-testid="anki-resource-tab-sketchy2"]').count() == 0
                and page.locator('[data-testid="anki-resource-tab-bootcamp"]').count() == 0
            )

            # Check mirrored Settings toggle in Unified Settings
            page.locator("header.eq-topbar button[aria-label='الإعدادات']").tap()
            page.wait_for_timeout(300)
            anki_cat = page.locator("button", has_text="أنكي و AMBOSS").first
            anki_cat.wait_for(state="visible", timeout=5000)
            anki_cat.tap()
            page.wait_for_selector('[data-testid="anki-settings-resource-card"]', timeout=5000)
            settings_cb = page.locator('[data-testid="anki-settings-resource-item-Lecture Notes"] input[type="checkbox"]')
            settings_mirrored = settings_cb.count() > 0 and not settings_cb.is_checked()
            settings_badge = page.locator('[data-testid="anki-settings-resource-badge"]')
            settings_badge_ok = settings_badge.count() > 0 and "3" in settings_badge.inner_text()

            # Return to Anki and click Show All
            back_btn = page.locator("button", has_text="العودة للمراجعة").first
            if back_btn.count() > 0:
                back_btn.tap()
            else:
                open_anki_tab(page)
            page.wait_for_selector('[data-testid="anki-filter-btn"]', timeout=10000)
            page.locator('[data-testid="anki-filter-btn"]').tap()
            page.wait_for_selector('[data-testid="anki-filter-resource-toggle"]', timeout=5000)
            page.locator('[data-testid="anki-filter-resource-toggle"]').tap()
            page.locator('[data-testid="anki-filter-resource-show-all"]').tap()
            page.wait_for_timeout(250)
            page.keyboard.press("Escape")
            page.wait_for_timeout(200)
            restored = (
                page.locator('[data-testid="anki-resource-tab-notes"]').count() == 1
                and page.locator('[data-testid="anki-resource-tab-sketchy2"]').count() == 1
                and page.locator('[data-testid="anki-resource-tab-bootcamp"]').count() == 1
            )

            record(
                "J_resource_filter_global_and_persist",
                c1_hidden and c2_hidden and persisted and settings_mirrored and settings_badge_ok and restored and ("3" in badge_text),
                f"badge={badge_text!r}, c1_hidden={c1_hidden}, c2_hidden={c2_hidden}, persisted={persisted}, settings_mirrored={settings_mirrored}, settings_badge_ok={settings_badge_ok}, restored={restored}",
            )

        # --- Check I: IO Viewer AMBOSS + hiding all tabs ---
        # Skip Card 1 -> Card 2 -> Card 3 (IO)
        page.locator('[data-testid="anki-skip-card"]').tap()
        page.wait_for_timeout(200)
        page.locator('[data-testid="anki-skip-card"]').tap()
        page.wait_for_timeout(400)
        io_stage = page.locator('[data-testid="anki-rich-card"][data-anki-mode="io-one-by-one"]')
        if io_stage.count() > 0:
            page.locator('[data-testid="anki-show-answer-btn"]').tap()
            page.wait_for_selector('[data-testid="anki-resource-tab-io-extra"]', timeout=10000)
            page.locator('[data-testid="anki-resource-tab-io-extra"]').tap()
            page.wait_for_timeout(500)
            io_hit = page.locator('[data-testid="anki-amboss-hit"][data-ht-amboss-term="pulmonary edema"]').first
            try:
                io_hit.wait_for(state="visible", timeout=5000)
                io_hit.tap()
                page.wait_for_timeout(550)
                io_ok = pop.is_visible() and "Pulmonary edema" in pop.inner_text()
                record("I_io_viewer_amboss", io_ok, f"popover_open={io_ok}, parent_hit_count={page.locator('[data-testid=\"anki-amboss-hit\"]').count()}")
                if pop.is_visible():
                    page.locator('[data-testid="anki-amboss-popover-close"]').tap()
                    page.wait_for_timeout(200)
            except Exception as exc:
                record("I_io_viewer_amboss", False, f"no AMBOSS parent hit inside IO Extra: {exc}")

            # Check K: Hide all IO tabs removes the resource tab strip completely
            if page.locator('[data-testid="anki-filter-btn"]').is_visible() and mode == "verify":
                page.locator('[data-testid="anki-filter-btn"]').tap()
                page.locator('[data-testid="anki-filter-resource-toggle"]').tap()
                for fname in ["Extra", "Personal Notes", "Missed Questions"]:
                    cb = page.locator(f'[data-testid="anki-filter-resource-item-{fname}"] input[type="checkbox"]')
                    if cb.count() > 0 and cb.is_checked():
                        cb.click()
                page.keyboard.press("Escape")
                page.wait_for_timeout(200)
                strip_gone = page.locator('[data-testid="anki-resource-tabs"]').count() == 0
                record("K_io_hide_all_removes_strip", strip_gone, f"strip_gone={strip_gone}")
                # Restore
                page.locator('[data-testid="anki-filter-btn"]').tap()
                page.locator('[data-testid="anki-filter-resource-toggle"]').tap()
                page.locator('[data-testid="anki-filter-resource-show-all"]').tap()
                page.keyboard.press("Escape")
                page.wait_for_timeout(150)

        # --- Check H: Tall card internal iframe scroll ---
        page.locator('[data-testid="anki-skip-card"]').tap()
        page.wait_for_timeout(500)
        tall_frame_el = page.locator("iframe[title='محتوى بطاقة أنكي']").first
        tall_frame_loc = page.frame_locator("iframe[title='محتوى بطاقة أنكي']").first
        tall_hit = page.locator('[data-testid="anki-amboss-hit"][data-ht-amboss-term="myocardial infarction"]').first
        tall_hit.wait_for(state="visible", timeout=8000)
        tall_hit.tap()
        page.wait_for_timeout(550)
        before_box = pop.bounding_box() if pop.is_visible() else None
        tall_info = page.evaluate(
            """() => {
              const iframe = document.querySelector("iframe[title='محتوى بطاقة أنكي']");
              if (!iframe || !iframe.contentWindow) return { before: 0, after: 0, maxScroll: 0 };
              const win = iframe.contentWindow;
              const doc = iframe.contentDocument;
              const before = win.scrollY;
              win.scrollTo(0, 500);
              return { before, after: win.scrollY, maxScroll: doc.body.scrollHeight - win.innerHeight };
            }"""
        )
        page.wait_for_timeout(250)
        after_vis = pop.is_visible()
        after_box = pop.bounding_box() if after_vis else None
        if expected_layout == "sheet":
            # Sheet stays fixed at bottom or dismisses when anchor scrolls out of iframe view
            h_ok = (not after_vis) or (after_box is not None and check_viewport_bounds(page, vw, vh)[0])
            record("H_tall_iframe_scroll", h_ok, f"scroll={tall_info}, after_vis={after_vis}, before={before_box}, after={after_box}")
        else:
            scrolled = tall_info["after"] > tall_info["before"]
            moved_or_dismissed = (not after_vis) or (
                before_box is not None
                and after_box is not None
                and abs(after_box["y"] - before_box["y"]) > 5
            )
            record(
                "H_tall_iframe_scroll",
                (not scrolled) or moved_or_dismissed,
                f"scroll={tall_info}, after_vis={after_vis}, before_y={before_box['y'] if before_box else None}, after_y={after_box['y'] if after_box else None}",
            )

        if console_errors:
            record("Z_console_pageerrors", False, "; ".join(console_errors))
        else:
            record("Z_console_pageerrors", True, "0 pageerrors")

    finally:
        context.close()
    return results


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=["baseline", "verify"], default="verify")
    args = parser.parse_args()

    port = find_free_port()
    proc = start_preview_server(port)
    base_url = f"http://127.0.0.1:{port}/"
    all_results: list[dict[str, Any]] = []
    try:
        with sync_playwright() as p:
            for engine_name, launcher in [("webkit", p.webkit), ("chromium", p.chromium)]:
                browser = launcher.launch(headless=True)
                try:
                    for vw, vh in [(820, 1180), (430, 932)]:
                        all_results.extend(run_suite_for_viewport(browser, engine_name, base_url, vw, vh, args.mode))
                finally:
                    browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()

    passed = sum(1 for r in all_results if r["ok"])
    failed = sum(1 for r in all_results if not r["ok"])
    print(f"\n=== Playwright Summary ({args.mode}): {passed} passed, {failed} failed ===")
    for r in all_results:
        status = "PASS" if r["ok"] else "FAIL"
        print(f"[{status}] {r['engine']:8s} {r['vp']:8s} {r['check']:36s} | {r['detail']}")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
