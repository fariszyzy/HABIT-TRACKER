"""
Playwright real-engine reproduction & verification for the 4 iPadOS PWA bug groups:
1. Top header (.eq-topbar) disappears / unsticks on scroll & subbar overlaps folder tabs
2. AnkiRichTextEditor loses selection on iPad touch, misplaces Cloze, lacks active format states
3. Keyboard over-scrolling / jump in Habits Daily Notes & AnkiCardEditor modal
4. Anki EXTRA / Lecture Notes text turns faint gray after leaving & returning to Anki tab

Usage:
  python scripts/verify_ipados_bugs.py --mode baseline
  python scripts/verify_ipados_bugs.py --mode verify
"""

from __future__ import annotations

import argparse
import json
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from typing import Any

from playwright.sync_api import BrowserContext, Page, Route, sync_playwright

REPO_ROOT = Path(__file__).resolve().parent.parent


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
    proc = subprocess.Popen(
        ["node", str(vite_js), "preview", "--host", "127.0.0.1", "--port", str(port), "--strictPort"],
        cwd=str(REPO_ROOT),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    wait_for_server(f"http://127.0.0.1:{port}/")
    return proc


def block_external(context: BrowserContext) -> None:
    def handle(route: Route) -> None:
        url = route.request.url
        if url.startswith("http://127.0.0.1:") or url.startswith("blob:") or url.startswith("data:"):
            route.continue_()
        else:
            route.abort()

    context.route("**/*", handle)


SEED_DATA_JS = r"""
async () => {
  // Seed SMLE lectures so SMLE scrolls vertically even on large viewports
  const specialties = ['Internal Medicine', 'Pediatrics', 'Surgery', 'OB/GYN', 'Psychiatry'];
  const lectures = Array.from({ length: 28 }, (_, i) => ({
    id: `pw-smle-${i + 1}`,
    title: `Lecture ${i + 1}: High-Yield Clinical Topic ${i + 1}`,
    specialty: specialties[i % specialties.length],
    source: 'UWorld',
    resourceUrl: '',
    status: i % 4 === 0 ? 'new' : 'learning',
    notes: `Notes for lecture ${i + 1}`,
    stability: i % 4 === 0 ? 0 : 4 + i,
    difficulty: 5,
    elapsedDays: 1,
    scheduledDays: 3,
    reps: i % 4 === 0 ? 0 : 2,
    lapses: 0,
    lastReviewDate: null,
    nextReviewDate: '2026-12-28',
    retrievability: i % 4 === 0 ? 0 : 0.72,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-27T00:00:00.000Z',
  }));
  localStorage.setItem('iqa_smle_lectures_v1', JSON.stringify(lectures));
  localStorage.setItem('iqa_theme_mode_v1', 'light');

  // Seed Anki IndexedDB with realistic AnKingOverhaul card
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
  const profileId = 'pw-ipados-profile';
  const nowIso = new Date().toISOString();

  // Realistic AnKingOverhaul CSS including fade/opacity/color quirks
  const ankingCss = `
    .card { font-family: Arial, sans-serif; font-size: 20px; text-align: center; color: black; background-color: #ffffff; }
    .cloze { font-weight: bold; color: #0070c0; }
    #extra, .extra { color: #333; font-size: 16px; }
    .extra-muted { color: #c7c7c7; }
    .faded-note { opacity: 0.35; }
    @keyframes ankingFade { from { opacity: 0.15; } to { opacity: 1; } }
    #extra, .lecture-anim { animation: ankingFade 300ms ease both; }
    .nightMode { background-color: #2f2f31; color: #d7d7d7; }
    .nightMode #extra, .nightMode .extra { color: #e2e2e2; }
    .nightMode .cloze { color: #8ab4f8; }
    .nightMode .extra-muted { color: #b5b5b5; }
  `;

  const models = [
    {
      name: 'AnKingOverhaul',
      id: 920001,
      fields: ['Text', 'Extra', 'One by one', 'First Aid', 'Lecture Notes', 'Bootcamp'],
      templates: {
        Cloze: { Front: '{{cloze:Text}}', Back: '{{cloze:Text}}<br>{{Extra}}' }
      },
      css: ankingCss
    }
  ];

  const decks = [
    { id: 201, name: 'AnKing Step Deck', config: { maxTaken: 60 }, stats: {} }
  ];

  const notes = [
    {
      noteId: 2001,
      modelName: 'AnKingOverhaul',
      tags: ['psychiatry', 'asd'],
      mod: 1700000100,
      fields: {
        Text: {
          value: 'Autism spectrum disorder is characterized by persistent deficits in {{c1::social communication}}.',
          order: 0
        },
        Extra: {
          value: "<div class=\"extra-inner\"><p>ASD was formerly referred to as 'pervasive developmental disorder'.</p><p class=\"extra-muted\">Key DSM-5 note: symptoms present in early developmental period.</p><span style=\"color:#cfcfcf\">Inline pale span check.</span> <span style=\"color:#ff0000\">AnKing Red Highlight</span> <span style=\"color:#128554\">Eqaa Green Highlight</span></div>",
          order: 1
        },
        'One by one': { value: '', order: 2 },
        'First Aid': { value: '<p>First Aid Psychiatry chapter: Autism spectrum disorder.</p>', order: 3 },
        'Lecture Notes': {
          value: "Line 1: Fetal heart rate baseline<br>Line 2: Normal variability 13\u201317 beats per min.",
          order: 4
        },
        Bootcamp: { value: '<p class="lecture-anim">Bootcamp summary with fade animation.</p>', order: 5 }
      }
    }
  ];

  const cards = [
    {
      cardId: 3001,
      note: 2001,
      deckName: 'AnKing Step Deck',
      modelName: 'AnKingOverhaul',
      ord: 0,
      mod: 1700000100,
      queue: 2,
      due: 0,
      dueOffset: 0,
      lapses: 0,
      interval: 10,
      observedAt: nowIso,
      question: '<div id="text">Autism spectrum disorder is characterized by persistent deficits in <span class="cloze">[...]</span>.</div>',
      answer: '<div id="text">Autism spectrum disorder is characterized by persistent deficits in <span class="cloze">social communication</span>.</div><hr id=answer><div id="extra">ASD was formerly referred to as \'pervasive developmental disorder\'.</div>',
    }
  ];

  const tx = db.transaction(['cards', 'notes', 'decks', 'models', 'collections', 'settings'], 'readwrite');
  for (const s of ['cards', 'notes', 'decks', 'models', 'collections', 'settings']) {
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
      collectionId: 'col-ipados-1',
      deltaCursor: 0,
      profileName: 'iPadOS Test Profile',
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

  await new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('tx error'));
    tx.onabort = () => reject(tx.error || new Error('tx abort'));
  });
  db.close();
}
"""


def parse_rgba(color: str) -> tuple[float, float, float, float]:
    s = color.strip().lower()
    if s == "transparent":
        return (0.0, 0.0, 0.0, 0.0)
    if s.startswith("rgb"):
        inner = s[s.find("(") + 1 : s.rfind(")")]
        parts = [p.strip() for p in inner.replace("/", ",").split(",") if p.strip()]
        r, g, b = float(parts[0]), float(parts[1]), float(parts[2])
        a = float(parts[3]) if len(parts) > 3 else 1.0
        return (r, g, b, a)
    return (0.0, 0.0, 0.0, 1.0)


def luminance(r: float, g: float, b: float) -> float:
    def ch(v: float) -> float:
        x = v / 255.0
        return x / 12.92 if x <= 0.03928 else ((x + 0.055) / 1.055) ** 2.4

    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b)


def contrast_ratio(fg: tuple[float, float, float, float], bg: tuple[float, float, float, float]) -> float:
    # Alpha-composite fg over bg
    a = fg[3]
    fr = fg[0] * a + bg[0] * (1.0 - a)
    fg_ = fg[1] * a + bg[1] * (1.0 - a)
    fb = fg[2] * a + bg[2] * (1.0 - a)
    l1 = luminance(fr, fg_, fb)
    l2 = luminance(bg[0], bg[1], bg[2])
    lighter, darker = max(l1, l2), min(l1, l2)
    return (lighter + 0.05) / (darker + 0.05)


def check_bug1_topbar_scroll(page: Page, engine: str) -> dict[str, Any]:
    """Bug 1: .eq-topbar stays fixed at y=0 and subbars sit directly beneath with zero gap."""
    results: dict[str, Any] = {"ok": True, "details": {}}

    # Test SMLE at iPad landscape (1180x820) AND portrait (768x1024)
    for label, vp in [("smle_portrait_768x1024", {"width": 768, "height": 1024}), ("smle_landscape_1180x820", {"width": 1180, "height": 820})]:
        page.set_viewport_size(vp)
        page.get_by_role("button", name="مراجعة SMLE").click()
        page.wait_for_timeout(300)
        scroll_info = page.evaluate("""() => {
          window.scrollTo(0, 0);
          return { scrollH: document.documentElement.scrollHeight, innerH: window.innerHeight };
        }""")
        page.evaluate("window.scrollTo(0, 420)")
        page.wait_for_timeout(250)
        geom = page.evaluate("""() => {
          const topbar = document.querySelector('.eq-topbar');
          const subbar = document.querySelector('.eq-smle-subbar');
          const tabs = document.querySelector('.eq-smle-tabs-grid');
          const tbRect = topbar ? topbar.getBoundingClientRect() : null;
          const sbRect = subbar ? subbar.getBoundingClientRect() : null;
          const tabsRect = tabs ? tabs.getBoundingClientRect() : null;
          const tbStyle = topbar ? getComputedStyle(topbar) : null;
          const topHit = tbRect ? document.elementFromPoint(tbRect.left + tbRect.width / 2, Math.max(2, tbRect.top + 10)) : null;
          const subHit = sbRect ? document.elementFromPoint(sbRect.left + sbRect.width / 2, Math.max(2, sbRect.top + sbRect.height / 2)) : null;
          return {
            scrollY: window.scrollY,
            position: tbStyle ? tbStyle.position : null,
            topbarTop: tbRect ? tbRect.top : null,
            topbarBottom: tbRect ? tbRect.bottom : null,
            subbarTop: sbRect ? sbRect.top : null,
            subbarBottom: sbRect ? sbRect.bottom : null,
            tabsTop: tabsRect ? tabsRect.top : null,
            topbarVar: getComputedStyle(document.documentElement).getPropertyValue('--eq-topbar-height').trim(),
            hitInsideTopbar: Boolean(topHit && topbar && topbar.contains(topHit)),
            hitInsideSubbar: Boolean(subHit && subbar && subbar.contains(subHit)),
          };
        }""")
        ok = (
            geom["position"] == "fixed"
            and geom["topbarTop"] is not None
            and abs(geom["topbarTop"]) <= 1.0
            and geom["subbarTop"] is not None
            and abs(geom["subbarTop"] - geom["topbarBottom"]) <= 1.5
            and geom["hitInsideTopbar"]
            and geom["hitInsideSubbar"]
        )
        results["details"][label] = {"scroll": scroll_info, "geom": geom, "ok": ok}
        if not ok:
            results["ok"] = False

    # Reset viewport to landscape and check Habits, Timeline, Settings, Anki
    page.set_viewport_size({"width": 1180, "height": 820})
    page.evaluate("window.scrollTo(0, 0)")

    # Check Habits
    page.get_by_role("button", name="العادات").click()
    page.wait_for_timeout(200)
    habits_geom = page.evaluate("""() => {
      window.scrollTo(0, 200);
      const tb = document.querySelector('.eq-topbar');
      const sb = document.querySelector('.eq-h-subbar');
      const tbRect = tb?.getBoundingClientRect();
      const sbRect = sb?.getBoundingClientRect();
      return {
        position: tb ? getComputedStyle(tb).position : null,
        topbarTop: tbRect?.top,
        topbarBottom: tbRect?.bottom,
        subbarTop: sbRect?.top,
        mainPaddingTop: getComputedStyle(document.querySelector('.eq-main')).paddingTop,
      };
    }""")
    h_ok = (
        habits_geom["position"] == "fixed"
        and habits_geom["topbarTop"] is not None
        and abs(habits_geom["topbarTop"]) <= 1.0
        and habits_geom["subbarTop"] is not None
        and habits_geom["topbarBottom"] is not None
        and habits_geom["subbarTop"] >= habits_geom["topbarBottom"] - 1.5
    )
    results["details"]["habits"] = {"geom": habits_geom, "ok": h_ok}
    if not h_ok:
        results["ok"] = False

    # Check Timeline
    page.get_by_role("button", name="الخط الزمني").click()
    page.wait_for_timeout(200)
    tl_geom = page.evaluate("""() => {
      window.scrollTo(0, 300);
      const tb = document.querySelector('.eq-topbar');
      const sb = document.querySelector('.eq-tl-subbar');
      return {
        position: tb ? getComputedStyle(tb).position : null,
        topbarTop: tb?.getBoundingClientRect().top,
        topbarBottom: tb?.getBoundingClientRect().bottom,
        subbarTop: sb?.getBoundingClientRect().top,
      };
    }""")
    tl_ok = (
        tl_geom["position"] == "fixed"
        and tl_geom["topbarTop"] is not None
        and abs(tl_geom["topbarTop"]) <= 1.0
        and tl_geom["subbarTop"] is not None
        and tl_geom["topbarBottom"] is not None
        and tl_geom["subbarTop"] >= tl_geom["topbarBottom"] - 1.5
    )
    results["details"]["timeline"] = {"geom": tl_geom, "ok": tl_ok}
    if not tl_ok:
        results["ok"] = False

    # Check Anki locked viewport (no double height / overlap)
    page.locator("nav.eq-nav button", has_text="أنكي").click()
    page.wait_for_timeout(400)
    anki_geom = page.evaluate("""() => {
      const tb = document.querySelector('.eq-topbar')?.getBoundingClientRect();
      const ws = document.querySelector('.eq-anki-ws')?.getBoundingClientRect();
      const app = document.querySelector('.eq-anki-app')?.getBoundingClientRect();
      return {
        innerH: window.innerHeight,
        appH: app?.height,
        topbarBottom: tb?.bottom,
        wsTop: ws?.top,
        wsBottom: ws?.bottom,
      };
    }""")
    a_ok = (
        anki_geom["wsTop"] is not None
        and anki_geom["topbarBottom"] is not None
        and anki_geom["wsTop"] >= anki_geom["topbarBottom"] - 1.5
        and (anki_geom["wsBottom"] or 9999) <= anki_geom["innerH"] + 1.5
    )
    results["details"]["anki_viewport"] = {"geom": anki_geom, "ok": a_ok}
    if not a_ok:
        results["ok"] = False

    return results


def open_anki_revealed_card(page: Page) -> None:
    page.locator("nav.eq-nav button", has_text="أنكي").click()
    # Wait for iframe to load
    page.wait_for_selector('[data-testid="anki-show-answer-btn"], [data-testid="anki-extra-card"]', timeout=10000)
    if page.locator('[data-testid="anki-extra-card"]').count() == 0:
        btn = page.get_by_test_id("anki-show-answer-btn")
        page.wait_for_function(
            "() => { const b = document.querySelector('[data-testid=\"anki-show-answer-btn\"]'); return b && !b.disabled; }",
            timeout=10000,
        )
        btn.click()
        page.wait_for_selector('[data-testid="anki-extra-card"]', timeout=10000)
    page.wait_for_timeout(400)


def check_bug2_rich_editor(page: Page, engine: str) -> dict[str, Any]:
    """Bug 2: Selection preserved across iPad touch tap, Cloze wraps in place, active states shown."""
    results: dict[str, Any] = {"ok": True, "details": {}}
    # Reveal card then click Edit
    page.wait_for_selector('[data-testid="anki-edit-card-btn"]', timeout=10000)
    page.get_by_test_id("anki-edit-card-btn").click()
    page.wait_for_selector('[data-testid="anki-card-editor"]', timeout=10000)
    page.wait_for_timeout(200)

    wysiwyg_sel = '[data-testid="anki-edit-textarea-Lecture Notes-wysiwyg"]'
    source_sel = '[data-testid="anki-edit-textarea-Lecture Notes"]'
    cloze_btn_sel = '[data-testid="anki-edit-textarea-Lecture Notes-cloze-new"]'
    wrapper_sel = '[data-testid="anki-edit-textarea-Lecture Notes-rich-wrapper"]'

    # 1. Select '13–17' inside Lecture Notes and simulate iPad tap (blur + collapsed sel before click)
    selected_ok = page.evaluate("""({ sel }) => {
      const el = document.querySelector(sel);
      if (!el) return { ok: false, reason: 'no editor' };
      el.focus();
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const idx = node.textContent.indexOf('13\\u201317');
        if (idx >= 0) {
          const range = document.createRange();
          range.setStart(node, idx);
          range.setEnd(node, idx + 5);
          const s = window.getSelection();
          s.removeAllRanges();
          s.addRange(range);
          document.dispatchEvent(new Event('selectionchange'));
          return { ok: true, selected: s.toString(), html: el.innerHTML };
        }
      }
      return { ok: false, reason: 'substring not found', html: el.innerHTML };
    }""", {"sel": wysiwyg_sel})

    # Simulate iPad touch blur that collapses caret to start of line 2 before click fires
    page.evaluate("""({ sel }) => {
      const el = document.querySelector(sel);
      if (el) {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
          const idx = node.textContent.indexOf('Line 2:');
          if (idx >= 0) {
            const collapsed = document.createRange();
            collapsed.setStart(node, idx);
            collapsed.collapse(true);
            el.blur();
            const s = window.getSelection();
            s.removeAllRanges();
            s.addRange(collapsed);
            document.dispatchEvent(new Event('selectionchange'));
            return;
          }
        }
        el.blur();
      }
      window.getSelection()?.removeAllRanges();
    }""", {"sel": wysiwyg_sel})
    page.wait_for_timeout(50)
    page.locator(cloze_btn_sel).click()
    page.wait_for_timeout(150)

    cloze_after = page.evaluate("""({ sourceSel, wysiwygSel }) => {
      const ta = document.querySelector(sourceSel);
      const ed = document.querySelector(wysiwygSel);
      return { value: ta?.value ?? '', html: ed?.innerHTML ?? '' };
    }""", {"sourceSel": source_sel, "wysiwygSel": wysiwyg_sel})

    cloze_ok = "{{c1::13\u201317}}" in cloze_after["value"] and "Normal variability {{c1::13\u201317}} beats per min." in cloze_after["value"]
    results["details"]["cloze_after_blur"] = {
        "selected": selected_ok,
        "after": cloze_after,
        "ok": cloze_ok,
    }
    if not cloze_ok:
        results["ok"] = False

    # 2. Select 'baseline' and tap Bold -> check formatting applied AND aria-pressed="true"
    page.evaluate("""({ sel }) => {
      const el = document.querySelector(sel);
      el.focus();
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const idx = node.textContent.indexOf('baseline');
        if (idx >= 0) {
          const range = document.createRange();
          range.setStart(node, idx);
          range.setEnd(node, idx + 8);
          const s = window.getSelection();
          s.removeAllRanges();
          s.addRange(range);
          document.dispatchEvent(new Event('selectionchange'));
          break;
        }
      }
      el.blur();
      window.getSelection()?.removeAllRanges();
    }""", {"sel": wysiwyg_sel})
    page.wait_for_timeout(50)

    bold_btn = page.locator(f'{wrapper_sel} button[aria-label="عريض"]')
    italic_btn = page.locator(f'{wrapper_sel} button[aria-label="مائل"]')
    underline_btn = page.locator(f'{wrapper_sel} button[aria-label="تسطير"]')

    bold_btn.click()
    page.wait_for_timeout(120)
    bold_pressed = bold_btn.get_attribute("aria-pressed")
    bold_html = page.evaluate("""({ sourceSel }) => document.querySelector(sourceSel)?.value ?? ''""", {"sourceSel": source_sel})
    bold_wrapped = ("<b>baseline</b>" in bold_html.lower()) or ("<strong>baseline</strong>" in bold_html.lower())

    italic_btn.click()
    page.wait_for_timeout(120)
    italic_pressed = italic_btn.get_attribute("aria-pressed")
    underline_btn.click()
    page.wait_for_timeout(120)
    underline_pressed = underline_btn.get_attribute("aria-pressed")

    final_html = page.evaluate("""({ sourceSel }) => document.querySelector(sourceSel)?.value ?? ''""", {"sourceSel": source_sel})
    fmt_ok = (
        bold_wrapped
        and bold_pressed == "true"
        and italic_pressed == "true"
        and underline_pressed == "true"
        and ("<i>" in final_html.lower() or "<em>" in final_html.lower())
        and ("<u>" in final_html.lower())
    )
    results["details"]["formatting_and_active_states"] = {
        "bold_wrapped": bold_wrapped,
        "bold_pressed": bold_pressed,
        "italic_pressed": italic_pressed,
        "underline_pressed": underline_pressed,
        "html": final_html,
        "ok": fmt_ok,
    }
    if not fmt_ok:
        results["ok"] = False

    # Close editor cleanly (without saving) for subsequent tests
    page.get_by_test_id("anki-edit-cancel-btn").click()
    page.wait_for_timeout(150)
    return results


def install_mock_visual_viewport(page: Page) -> None:
    """Install a controllable window.visualViewport mock for simulating iPad keyboard open/close."""
    page.evaluate("""() => {
      if (window.__mockVvInstalled) return;
      window.__mockVvInstalled = true;
      const listeners = { resize: [], scroll: [] };
      const state = { width: window.innerWidth, height: window.innerHeight, offsetTop: 0, offsetLeft: 0, scale: 1 };
      const mock = {
        get width() { return state.width; },
        get height() { return state.height; },
        get offsetTop() { return state.offsetTop; },
        get offsetLeft() { return state.offsetLeft; },
        get scale() { return state.scale; },
        get pageTop() { return window.scrollY + state.offsetTop; },
        get pageLeft() { return window.scrollX + state.offsetLeft; },
        addEventListener(type, fn) { if (listeners[type]) listeners[type].push(fn); },
        removeEventListener(type, fn) { if (listeners[type]) listeners[type] = listeners[type].filter(f => f !== fn); },
      };
      try {
        Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => mock });
      } catch (e) {
        window.__mockVvFailed = String(e);
      }
      window.__setMockVv = (h, offsetTop = 0) => {
        state.height = h;
        state.offsetTop = offsetTop;
        for (const fn of [...listeners.resize]) fn(new Event('resize'));
        for (const fn of [...listeners.scroll]) fn(new Event('scroll'));
      };
    }""")


def check_bug3_keyboard_scroll(page: Page, engine: str) -> dict[str, Any]:
    """Bug 3: Keyboard open on already-visible Daily Notes must not jump page up; CardEditor stays pinned."""
    results: dict[str, Any] = {"ok": True, "details": {}}
    page.set_viewport_size({"width": 1180, "height": 820})

    # Re-navigate cleanly to load visualViewport hook against our mock
    page.add_init_script("""(() => {
      const listeners = { resize: [], scroll: [] };
      const state = { width: window.innerWidth, height: window.innerHeight, offsetTop: 0, offsetLeft: 0, scale: 1 };
      const mock = {
        get width() { return state.width; },
        get height() { return state.height; },
        get offsetTop() { return state.offsetTop; },
        get offsetLeft() { return state.offsetLeft; },
        get scale() { return state.scale; },
        get pageTop() { return window.scrollY + state.offsetTop; },
        get pageLeft() { return window.scrollX + state.offsetLeft; },
        addEventListener(type, fn) { if (listeners[type]) listeners[type].push(fn); },
        removeEventListener(type, fn) { if (listeners[type]) listeners[type] = listeners[type].filter(f => f !== fn); },
      };
      Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => mock });
      window.__setMockVv = (h, offsetTop = 0) => {
        state.height = h;
        state.offsetTop = offsetTop;
        for (const fn of [...listeners.resize]) fn(new Event('resize'));
        for (const fn of [...listeners.scroll]) fn(new Event('scroll'));
      };
    })();""")
    page.reload(wait_until="domcontentloaded")
    page.wait_for_selector('[data-testid="day-journal-textarea"]', timeout=10000)
    page.wait_for_timeout(300)

    # Record initial scrollY, textarea rect, and main paddingBottom
    before = page.evaluate("""() => {
      const ta = document.querySelector('[data-testid="day-journal-textarea"]');
      const main = document.querySelector('.eq-main');
      const r = ta.getBoundingClientRect();
      return {
        scrollY: window.scrollY,
        taTop: r.top,
        taBottom: r.bottom,
        paddingBottom: parseFloat(getComputedStyle(main).paddingBottom),
        scrollHeight: document.documentElement.scrollHeight,
      };
    }""")

    # Focus Daily Notes textarea and open simulated iPad landscape keyboard (820 -> 430)
    page.get_by_test_id("day-journal-textarea").click()
    page.evaluate("window.__setMockVv(430, 0)")
    page.wait_for_timeout(600)

    after_open = page.evaluate("""() => {
      const tb = document.querySelector('.eq-topbar')?.getBoundingClientRect();
      const tabs = document.querySelector('.eq-h-tabs')?.getBoundingClientRect();
      const ta = document.querySelector('[data-testid="day-journal-textarea"]')?.getBoundingClientRect();
      const main = document.querySelector('.eq-main');
      return {
        scrollY: window.scrollY,
        topbarTop: tb?.top,
        tabsTop: tabs?.top,
        taTop: ta?.top,
        taBottom: ta?.bottom,
        paddingBottom: parseFloat(getComputedStyle(main).paddingBottom),
        kbInsetVar: getComputedStyle(document.documentElement).getPropertyValue('--app-kb-inset').trim(),
        scrollHeight: document.documentElement.scrollHeight,
      };
    }""")

    # Type into Daily Notes and wait for autosave
    page.get_by_test_id("day-journal-textarea").fill("Today I reviewed cardiology and nephrology.")
    page.wait_for_timeout(900)
    after_type = page.evaluate("""() => ({ scrollY: window.scrollY })""")

    # Reset keyboard and check CardEditor
    page.evaluate("window.__setMockVv(820, 0)")
    page.wait_for_timeout(200)

    # Assertions for Habits Daily Notes:
    # - When the textarea's top/head (top + 72px) is already visible above 430px, scroll jump MUST be 0px & padding jump MUST be 0px.
    # - When a banner pushes taTop close to the keyboard edge, allow only the minimal delta (<= 80px) without ever pushing TopBar/tabs off-screen or adding 390px void!
    notes_jump = after_open["scrollY"] - before["scrollY"]
    padding_jump = after_open["paddingBottom"] - before["paddingBottom"]
    head_already_visible = (before["taTop"] + 72) <= (430 - 16)
    max_allowed_jump = 10 if head_already_visible else 80
    notes_ok = (
        abs(notes_jump) <= max_allowed_jump
        and abs(after_type["scrollY"] - after_open["scrollY"]) <= 10
        and (after_open["topbarTop"] is not None and abs(after_open["topbarTop"]) <= 1.5)
        and (after_open["tabsTop"] is not None and after_open["tabsTop"] >= 0)
        and padding_jump < 120
    )
    results["details"]["habits_daily_notes"] = {
        "before": before,
        "after_open": after_open,
        "after_type": after_type,
        "notes_jump": notes_jump,
        "padding_jump": padding_jump,
        "ok": notes_ok,
    }
    if not notes_ok:
        results["ok"] = False

    # Now check AnkiCardEditor with simulated keyboard (820 -> 430)
    open_anki_revealed_card(page)
    page.get_by_test_id("anki-edit-card-btn").click()
    page.wait_for_selector('[data-testid="anki-card-editor"]', timeout=10000)
    page.wait_for_timeout(200)

    page.locator('[data-testid="anki-edit-textarea-Lecture Notes-wysiwyg"]').click()
    page.evaluate("window.__setMockVv(430, 0)")
    page.wait_for_timeout(350)

    editor_geom = page.evaluate("""() => {
      const form = document.querySelector('[data-testid="anki-card-editor"]');
      const fRect = form?.getBoundingClientRect();
      const scroll = form?.querySelector('.eq-form-scroll')?.getBoundingClientRect();
      return {
        scrollY: window.scrollY,
        formTop: fRect?.top,
        formBottom: fRect?.bottom,
        formHeight: fRect?.height,
        scrollHeight: scroll?.height,
        vvHeight: window.visualViewport?.height,
      };
    }""")

    editor_ok = (
        editor_geom["formTop"] is not None
        and editor_geom["formTop"] >= -1.0
        and editor_geom["formTop"] <= 80.0
        and (editor_geom["formBottom"] or 9999) <= 431.5
    )
    results["details"]["anki_card_editor"] = {"geom": editor_geom, "ok": editor_ok}
    if not editor_ok:
        results["ok"] = False

    page.evaluate("window.__setMockVv(820, 0)")
    page.get_by_test_id("anki-edit-cancel-btn").click()
    page.wait_for_timeout(150)
    return results


def sample_iframe_text_contrast(page: Page, container_selector: str) -> list[dict[str, Any]]:
    return page.evaluate("""({ sel }) => {
      const container = document.querySelector(sel);
      if (!container) return [{ error: 'no container' }];
      const iframe = container.querySelector('iframe');
      if (!iframe) return [{ error: 'no iframe' }];
      const doc = iframe.contentDocument;
      if (!doc?.body) return [{ error: 'no iframe doc' }];
      const view = doc.defaultView;
      const bgColor = view.getComputedStyle(doc.body).backgroundColor;
      const out = [];
      const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const text = (node.textContent || '').trim();
        if (!text) continue;
        const el = node.parentElement;
        if (!el) continue;
        const cs = view.getComputedStyle(el);
        // Compute effective opacity up the tree
        let effOpacity = 1;
        let cur = el;
        while (cur && cur.nodeType === 1) {
          effOpacity *= parseFloat(view.getComputedStyle(cur).opacity || '1');
          cur = cur.parentElement;
        }
        out.push({
          text: text.slice(0, 60),
          tag: el.tagName,
          className: el.className,
          color: cs.color,
          bg: bgColor,
          opacity: effOpacity,
        });
      }
      return out;
    }""", {"sel": container_selector})


def evaluate_contrast_samples(samples: list[dict[str, Any]], min_ratio: float = 4.5) -> tuple[bool, list[dict[str, Any]]]:
    failures = []
    for s in samples:
        if "error" in s:
            failures.append(s)
            continue
        fg = parse_rgba(s["color"])
        bg = parse_rgba(s["bg"])
        # Incorporate effective opacity into fg alpha
        fg = (fg[0], fg[1], fg[2], fg[3] * float(s["opacity"]))
        ratio = contrast_ratio(fg, bg)
        chroma = max(fg[0], fg[1], fg[2]) - min(fg[0], fg[1], fg[2])
        is_highlight = "Highlight" in s.get("text", "")
        if is_highlight:
            if chroma < 28 or float(s["opacity"]) < 0.99 or ratio < 2.6:
                failures.append({**s, "ratio": round(ratio, 2), "chroma": round(chroma, 1), "reason": "chromatic highlight degraded"})
        elif ratio < min_ratio or float(s["opacity"]) < 0.99:
            failures.append({**s, "ratio": round(ratio, 2)})
    return (len(failures) == 0 and len(samples) > 0, failures)


def check_bug4_extra_contrast(page: Page, engine: str) -> dict[str, Any]:
    """Bug 4: EXTRA and Lecture Notes / Bootcamp remain crisp high-contrast before AND after tab switch."""
    results: dict[str, Any] = {"ok": True, "details": {}}

    for theme in ["light", "dark"]:
        page.evaluate(f"localStorage.setItem('iqa_theme_mode_v1', '{theme}'); document.documentElement.setAttribute('data-theme', '{theme}');")
        page.reload(wait_until="domcontentloaded")
        page.wait_for_timeout(200)
        open_anki_revealed_card(page)

        # Open Bootcamp tab (which has animation + Lecture Notes)
        bootcamp_tab = page.locator('[data-testid^="anki-resource-tab-"]', has_text="Bootcamp")
        if bootcamp_tab.count() > 0:
            bootcamp_tab.click()
            page.wait_for_timeout(450)

        before_extra = sample_iframe_text_contrast(page, '[data-testid="anki-extra-card"]')
        before_res = sample_iframe_text_contrast(page, '[data-testid="anki-resource-reading-panel"]')
        b_ex_ok, b_ex_fail = evaluate_contrast_samples(before_extra)
        b_re_ok, b_re_fail = evaluate_contrast_samples(before_res)

        # Switch tab: Anki -> Habits -> SMLE -> Anki (twice!)
        for _ in range(2):
            page.locator("nav.eq-nav button", has_text="العادات").click()
            page.wait_for_timeout(150)
            page.locator("nav.eq-nav button", has_text="مراجعة SMLE").click()
            page.wait_for_timeout(150)
            page.locator("nav.eq-nav button", has_text="أنكي").click()
            page.wait_for_timeout(450)

        after_extra = sample_iframe_text_contrast(page, '[data-testid="anki-extra-card"]')
        after_res = sample_iframe_text_contrast(page, '[data-testid="anki-resource-reading-panel"]')
        a_ex_ok, a_ex_fail = evaluate_contrast_samples(after_extra)
        a_re_ok, a_re_fail = evaluate_contrast_samples(after_res)

        t_ok = b_ex_ok and b_re_ok and a_ex_ok and a_re_ok
        results["details"][theme] = {
            "before_extra_failures": b_ex_fail,
            "before_res_failures": b_re_fail,
            "after_extra_failures": a_ex_fail,
            "after_res_failures": a_re_fail,
            "ok": t_ok,
        }
        if not t_ok:
            results["ok"] = False

    # Restore light theme
    page.evaluate("localStorage.setItem('iqa_theme_mode_v1', 'light'); document.documentElement.setAttribute('data-theme', 'light');")
    return results


def run_engine(engine_name: str, base_url: str) -> dict[str, Any]:
    report: dict[str, Any] = {"engine": engine_name, "pageerrors": [], "bugs": {}}
    with sync_playwright() as p:
        launcher = p.webkit if engine_name == "webkit" else p.chromium
        browser = launcher.launch()
        context = browser.new_context(
            viewport={"width": 1180, "height": 820},
            has_touch=True,
            is_mobile=False,
        )
        block_external(context)
        page = context.new_page()
        page.on("pageerror", lambda err: report["pageerrors"].append(str(err)))

        page.goto(base_url, wait_until="domcontentloaded")
        page.evaluate(SEED_DATA_JS)
        page.reload(wait_until="domcontentloaded")
        page.wait_for_timeout(400)

        # Bug 1
        report["bugs"]["bug1_topbar"] = check_bug1_topbar_scroll(page, engine_name)

        # Bug 2 (currently on Anki after Bug 1; reveal card)
        open_anki_revealed_card(page)
        report["bugs"]["bug2_rich_editor"] = check_bug2_rich_editor(page, engine_name)

        # Bug 3
        report["bugs"]["bug3_keyboard_scroll"] = check_bug3_keyboard_scroll(page, engine_name)

        # Bug 4
        report["bugs"]["bug4_extra_contrast"] = check_bug4_extra_contrast(page, engine_name)

        browser.close()
    return report


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=["baseline", "verify"], default="verify")
    args = parser.parse_args()

    port = find_free_port()
    proc = start_preview_server(port)
    base_url = f"http://127.0.0.1:{port}/"
    try:
        all_reports = []
        for engine in ["chromium", "webkit"]:
            all_reports.append(run_engine(engine, base_url))

        print(json.dumps(all_reports, indent=2, ensure_ascii=False))

        overall_ok = all(
            len(r["pageerrors"]) == 0 and all(b["ok"] for b in r["bugs"].values())
            for r in all_reports
        )
        if args.mode == "verify":
            return 0 if overall_ok else 1
        # Baseline mode succeeds as long as the probe ran (we expect bug failures!)
        return 0
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()


if __name__ == "__main__":
    raise SystemExit(main())
