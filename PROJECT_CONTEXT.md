# إيقاع — Project Context

## Project Overview & Design Language

- Personal Arabic RTL PWA using React 19, TypeScript, Vite, and Tailwind v4.
- The shared Eqaa shell uses a warm paper canvas (#F6F4EE) and a graphite dark canvas (#202120). Theme preference lives in Settings and is applied by index.html before rendering. Legacy views retain their own palettes.
- Focus Mode (`وضع التركيز`) hides the app navigation. Habits shows a dedicated checklist for today. The other tabs keep their existing Focus layouts.
- Desktop, iPad, and mobile target: 0 px page-level horizontal overflow. Measure after layout changes.
- `src/App.tsx` wires the four tabs (`العادات`, `مراجعة SMLE`, `أنكي`, `الخط الزمني`) plus Settings, their stores, the linked SMLE habit, and the dismissible Drive alert. The 5-phase Eqaa warm-editorial redesign + consolidated pre-go-live review fixes (2026-12-27) are complete and ready for go-live: default Quit habit hex color (`#0F8A5F`), journal pre-hydration `readOnly`, legacy dark header override removal, `AnkiCardEditor` Escape deferral over open popovers/dialogs, `PWAInstallGuideModal` Escape dismissal, `100dvh` height safety, repo-wide `desktop.ini` ignoring, and temporary redesign mockups removed.
- `src/main.tsx` boots React. `vite.config.ts` configures the installable PWA and production assets.

| Tab | Main interactions |
| --- | --- |
| العادات | Open Book workspace with seven day tabs, selected-day actions, weekly streak halos, a daily journal folio, and an upcoming habits inset. |
| مراجعة SMLE | Open Book with four retention tabs, specialty filters, a priority-grouped list or grid, and a selected lecture folio. |
| الخط الزمني | Open Book with month and schedule, synced journal, and yearly overview tabs. The folio adapts to the selected period and opens completed and archived habits. |
| أنكي | Offline-first review in a bounded study frame with a compact rim, scrollable card and Extra, and a fixed-position-in-layout rating dock. |

- Habits: `DayDetailDrawer` supports excuses, per-habit log notes, and manual saving through the shared journal editor. Its Freeze slot stays in place when the action is unavailable.
- Habits: `HabitDrawer` shows a live rhythm preview, build/quit types, four cadence modes, and collapsed optional accordions. New Build habits sample the least-used active palette colors. New Quit habits default to emerald, and explicit swatches persist across type changes.
- Habits: The live SMLE queue opens the selected lecture in the existing retrieval modal. Reaching the goal there can complete the linked habit.
- SMLE: `SmleLectureDrawer` appends blank rows as resource links and bulk lecture titles are entered. Bulk Enter advances focus and multiline paste splits titles into rows. `LectureInspector` shows the saved `resourceUrls`, review dates, notes, and linked Anki counts.
- SMLE: The retrieval dialog supports Blurt, Question Bank, and all four FSRS ratings. The exam countdown opens the SMLE settings drawer with scheduling, linked habit, and JSON backup controls.
- Timeline: The month calendar and yearly tapestry open the shared day drawer. Month pillars open their month in the calendar. Month and year navigation stop at the current period.
- Timeline: The journal uses the Habits editor's account and date drafts. Today's quick composer waits for hydration before autosaving. Past notes open for manual edits in the day drawer. Rejected saves retain the draft for retry.
- Timeline: Journal dots, Spine icons and progress bars, and Folio rankings use each habit's configured color on a contrasting backing. Upcoming and archived state indicators retain their own colors.
- Timeline: Annual adherence divides completed habits by elapsed eligible scheduled habits. Rest and excused days preserve streaks without adding completions, and future days never contribute to totals. As in the month engine, archived habits are excluded from calculations. Finished finite habits follow the existing lifecycle state.
- Anki: Basic, Typed, Cloze and AnKing Cloze, Word Catcher audio, Native and Closet Image Occlusion, AI-MCQ, and AI-Match. Revealed image occlusion has side-by-side image and notes on desktop.
- Anki: Multi-Cloze / `One by one` Answer Reveal defaults to uncovered blanks (Question side strictly covered), opaque `surfaceBg` + end-of-`<body>` override + `neutralizeNearBlackWrappers` + matching `<meta name="color-scheme">` in `ankiFrame.ts` / `AnkiRichCard.tsx` (eliminating `#121212` boxes while preserving `.cloze`, `<mark>`, colored mnemonics, and dark `<th>` tables), RTL `<select>` chevron spacing, two-stage Undo (`Z`), Dry-Run (وضع التجربة) in تصفية, and flags `0–7` (zero clears).
- Anki: `AnkiCardEditor` exposes editable note fields, collapses empty auxiliary fields, and preserves full-resolution attachments. Per-field Arabic attach controls accept drag/drop and `Ctrl+V`. Live thumbnails open `AnkiImageLightbox` for zoom.
- Anki: The dock keeps Reveal or all four ratings visible beneath the card, with flags, smart Hide or Undo, and Suspend (`تعليق` / `!`). Suspend queues a `card-suspend` event for sync. Focus Mode hides the rim and dock side buttons. Deck, filters, flags, and lecture links use body-portaled popovers that fit the visual viewport.
- Anki: Add Note uses a native modal and locks workspace scrolling. Its searchable tree shows real note targets by deck ID and keeps the selected deck when the note type changes. The deck popover stays inside the open dialog and closes before the form on Escape.
- Anki: `AnkiSettingsView` handles profiles, deck scope, sync status, and connection controls.
- Anki: Controlled AMBOSS hover/tap pop-ups handle iPad touch targets and fit the visual viewport. They support instant prefetch, a local LRU cache, an optional front-side toggle, full-width diagrams, click-to-zoom `AnkiImageLightbox` (`referrerPolicy="no-referrer"`), and safe append-only Save-to-Card.

## Verified Codebase Map

| File | Responsibility |
| --- | --- |
| `src/components/TopBar.tsx` | Responsive app navigation, focus, install, offline status and contextual actions. |
| `src/styles/eqaa-*.css` | Namespaced light/dark tokens and shell/primitive styles. |
| `src/components/ui/` | Shared workspace, tabs, progress, overlay and status components. |
| `src/components/habits/HabitsWorkspace.tsx` | Week/day selection, priority groups, filters, ordering, and adaptive layout. |
| `src/components/habits/WeekDayTabs.tsx` and `HabitFilters.tsx` in the same folder | Seven day tabs, date navigation, search, filters, sort, and archive link. |
| `src/components/habits/HabitRow.tsx` and `HabitHaloStrip.tsx` in the same folder | Build and quit actions, status glyphs, reminders, and weekly streak halos. |
| `src/components/habits/HabitDayFolio.tsx` and `HabitFocusList.tsx` in the same folder | Day progress, upcoming habits, and today's Focus checklist. |
| `src/components/habits/SmleQueuePopover.tsx` | Live overdue, due, and new lecture preview and targeted session launch. |
| `src/components/DayJournalEditor.tsx` | Ruled-paper editor with account/date drafts, autosave, and explicit retries. |
| `src/styles/eqaa-habits.css` | Open Book with a compact seven-column rhythm strip, habit-colored halos, a ruled journal, and the nearest upcoming habit card. Also styles Focus and the Habits drawers in both themes. |
| `src/components/DayDetailDrawer.tsx` | Daily habit actions, freeze, and journal. |
| `src/components/HabitDrawer.tsx` | Habit form, cadence controls, and rhythm preview. |
| `src/components/TimelineView.tsx` and `src/components/MonthlyInsightsSection.tsx` | Timeline tabs, bounded date navigation, and day selection in the monthly calendar. |
| `src/components/timeline/` | Vertical schedule, adaptive folio, journal log, annual hero and charts, and archive actions with inline deletion confirmation. |
| `src/utils/yearAnalytics.ts` | Pure 365- or 366-day analytics, eligible completion totals, calendar-year streaks, and journal day snapshots. |
| `src/styles/eqaa-timeline.css` | Warm editorial and dark Timeline tokens, including calendar states, tapestry levels, and stacked layouts. |
| `src/components/UnifiedSettingsView.tsx` | Unified settings with contextual deep links and two-step demo-data cleanup under `عام والمظهر`. |
| `src/components/SyncView.tsx` | Habit cloud sign-in and local data migration UI. |
| `src/components/SmleView.tsx` | SMLE workspace composition and lecture, settings, and retrieval overlays. |
| `src/components/smle/SmleWorkspace.tsx` | Status folders, search and list/grid, goal and specialty rail, and selected-lecture state. |
| `src/components/smle/LectureInspector.tsx`, `LectureNotesEditor.tsx`, and `smleNoteDrafts.ts` in the same folder | Semantic lecture folio, ruled-paper editor, and account/lecture drafts. |
| `src/styles/eqaa-smle.css` | Warm and dark Open Book layouts, mobile stacking, and SMLE overlays. |
| `src/components/SmleLectureDrawer.tsx` | Lecture create/edit and bulk title parsing. |
| `src/components/SmleSettingsDrawer.tsx` | Scheduling settings and JSON import/export. |
| `src/components/SmleRetrievalModal.tsx` | Retrieval session inputs and FSRS rating previews. |
| `src/components/DatePickerField.tsx` | Shared date input. |
| `src/components/AnkiView.tsx` | Review session, keyboard precedence, and smart Hide or Undo eligibility. |
| `src/components/anki/` | Review controls, Bridge and mode statuses, conflict inspector, and resource pills. |
| `src/styles/eqaa-anki.css` | Warm and dark study surfaces, central scroller, notched rating controls, and Anki overlay tokens. |
| `src/components/AnkiRichCard.tsx` | Rich card rendering, media, and interactive review content. |
| `src/components/AnkiCardEditor.tsx` | Note-field editing and attachment previews. |
| `src/components/AnkiImageLightbox.tsx` | Enlarged image viewing and zoom. |
| `src/components/AnkiAmbossPopover.tsx` | Controlled AMBOSS term definition pop-up and Save-to-Card UI. |
| `src/components/AnkiIoViewer.tsx` | Image Occlusion review. |
| `src/components/AnkiIoEditor.tsx` | Image Occlusion mask editing. |
| `src/components/AnkiAddNoteModal.tsx`, `src/components/ui/NativeModal.tsx` | Note creation, native modality, shared scroll lock, and focus restoration. |
| `src/components/AnkiDeckPicker.tsx` | Searchable deck tree for review filters and note creation. |
| `src/components/AnkiSettingsView.tsx` | Anki connection, sync, and profile settings UI. |
| `src/components/PWAInstallButton.tsx` | Installation and offline status UI. |
| `src/components/ErrorBoundary.tsx` | React render error fallback. |
| `src/hooks/useHabitStore.ts` | Habit state, local persistence, cloud subscriptions, and mutations. |
| `src/hooks/useSmleStore.ts` | Lecture/settings state, cloud readiness, notes updates, reviews, and import. |
| `src/hooks/useAnkiStore.ts` | Profiles, review queue, sync, edits, and simulation guards. |
| `src/hooks/useHabitReminders.ts` | Habit reminder handling. |
| `src/hooks/useThemeMode.ts` | Theme state and persistence. |
| `src/hooks/useVisualViewport.ts`, `src/utils/keyboardViewport.ts` | Frame-batched visual viewport height, top offset, and keyboard state. Reveals clipped fields in the nearest designated scroll owner. |
| `src/hooks/usePWAInstall.ts` | Browser install prompt and online status hooks. |
| `src/lib/firebase.ts` | Shared Firebase initialization. |
| `src/lib/firestoreStore.ts` | Habit, log, freeze, and journal cloud operations. |
| `src/lib/smleFirestoreStore.ts` | Lecture/settings validation, subscriptions, and a dedicated notes-only cloud write. |
| `src/lib/fsrs.ts` | SMLE scheduling, retention, rating previews, and queue priority. |
| `src/lib/ankiDb.ts` | IndexedDB profiles, snapshots, media, and pending events. |
| `src/lib/ankiConnect.ts` | Fast Bridge health, bounded Desktop readiness and AnkiWeb observation, deck listing, and snapshots. |
| `src/lib/ankiSync.ts` | Bridge receipts, event upload, delta application, and conflict resolution acknowledgments. |
| `src/lib/ankiDrive.ts` | Browser OAuth and pending event/media uploads. |
| `src/lib/ankiMedia.ts` | Media discovery, caching, attachment validation, and staging. |
| `src/lib/ankiFieldHtml.ts` | Editor HTML parsing, reconstruction, and safe edit validation. |
| `src/lib/ankiCloze.ts` | Cloze parsing and lecture-to-card summaries. |
| `src/lib/ankiRender.ts` | Card content and note model interpretation. |
| `src/lib/ankiFrame.ts` | Sandboxed Anki template rendering, opaque `surfaceBg`, `neutralizeNearBlackWrappers`, matching `<meta name="color-scheme">`, and media resolution. |
| `src/lib/ankiIo.ts` | Native and Closet Image Occlusion parsing and geometry. |
| `src/lib/ankiSchedule.ts` | Provisional offline reviews and interval previews. |
| `src/lib/ankiStoreHelpers.ts` | Review card composition, reconnect, and Dry-Run state. |
| `src/lib/ankiPreview.ts` | In-memory UI Preview fixtures. |
| `src/lib/ankiResourceFields.ts` | Stable AnKing resource discovery, custom field exclusions, and media indicators. |
| `src/lib/ankiDeckTree.ts` | Deck hierarchy, search, and selection helpers. |
| `src/lib/ankiExport.ts` | Emergency pending-event export. |
| `src/lib/ankiAmboss.ts` | AMBOSS term parsing, HTML helpers, and safe append-only save logic. |
| `src/lib/ankiAmbossClient.ts` | AMBOSS API client, prefetching, and local LRU definition cache. |
| `src/lib/pwaUpdate.ts` | Service worker update checks and shell refresh. |
| `src/utils/habitEngine.ts` | Calendar math, cadence, logs, streaks, and analytics. |
| `src/utils/habitPresentation.ts` | Halo connections, finite-habit badges, and the Habits summary of the shared SMLE queue. |
| `src/utils/smlePresentation.ts` | Shared lecture priority, live retention themes, due dates, specialty averages, and review pips. |
| `src/utils/habitIcons.tsx` | Habit icon catalog and resolution. |
| `src/utils/arabicGrammar.ts` | Arabic count and plural formatting. |
| `src/utils/seedData.ts` | Deterministic sample habit data. |
| `src/utils/smleSeedData.ts` | Deterministic sample lecture data. |
| `src/types/habit.ts` | Habit, cadence, log, and analytics types. |
| `src/types/smle.ts` | Lectures, settings, FSRS state, and linked-habit contract. |
| `src/types/anki.ts` | Snapshots, note fields, flags, queued events, and sync contracts. |

## Data Persistence, Sync & Related Repos

- Habits use local storage for habits, logs, freezes, and notes. Signed-in cloud operations use Firestore.
- Journal writes are enabled after auth and the authoritative day-note snapshot. The editor retains pending or failed drafts in memory by account and date. The folio and day drawer share those drafts.
- SMLE uses local storage for lectures and settings, with separate Firestore subscriptions and writes for signed-in users.
- Demo cleanup removes deterministic sample habits and lectures and records local dismissal. An empty cloud collection is authoritative after hydration. Automatic migration filters out local demo rows even on devices without a dismissal flag.
- The SMLE folio autosaves edits after auth and the authoritative lecture snapshot. Signed-out users can save explicitly to local storage. Failed drafts stay in memory by account and lecture until a successful retry or full lecture edit.
- Anki uses profile-scoped IndexedDB for offline review, cached media, and pending events.
- PC Bridge (`D:\HOME\06_Server\anki-sync-bridge`) is a separate repo. Changes there require an explicit request.
- The Bridge provides two-way desktop Anki RPC sync. Browser events go up and collection changes come back.
- Phase 5 stores conflict evidence and resolution dispositions with queued events. Eqaa sends up to 50 acknowledgments per Bridge request. Multiple pages require the Bridge to advertise `paginated_conflict_resolutions: true`. Eqaa sends `has_more: true` until the last page so the Bridge can hold Drive ingestion between pages. A Bridge conflict leaves the local resolution intact and surfaces a warning.
- Phase 6B distinguishes local changes, Desktop commits, and AnkiWeb collection and media completion. Explicit Desktop actions can request startup. The saved-token check stays passive, and older Bridges can omit lifecycle fields and the new POST routes.
- Phase 7B uses Bridge health capabilities before calling startup, AnkiWeb sync, or conflict acknowledgment endpoints. Pending conflict decisions must be confirmed before Desktop sync or manual Drive ingest can flush queued originals. The conflict inspector retains the Desktop receipt's card and note evidence after active records are pruned.
- UI Preview and Dry-Run cancel and fence in-flight Anki Drive backups. AnkiWeb status exposes profile mismatch, Desktop sync in progress, and media sync disabled. At widths below 368 px, weekly habit controls wrap onto two rows with at least 44 px per target and a 4 px gap.
- Browser Google Drive OAuth (رفع المتصفح) queues pending changes remotely. The PC-side DrivePoller (دمج الحاسوب التلقائي) ingests them.
- The app shell shows a slim dismissible Drive alert when pending changes need attention.
- Related setup history lives in `D:\HOME\06_Server\FARIS-Docs\CHANGELOG.md`.

## Critical Invariants ("Do Not Break" Guardrails)
- Anki: Resource HTML and media always use CardFrame. The 15 named AnKing resources come first and safe custom fields keep model order. Native and Closet masks keep their SVG transforms and their own back resources.
- Dry-Run (وضع التجربة) and UI Preview Mode must make zero writes to IndexedDB, the Bridge, or Drive.
- Bridge health has a 2.7 s per-request timeout. Startup polling is capped at 60 s. After a Desktop commit or manual AnkiWeb sync, follow-up health checks run only while the Bridge reports active work, for up to 90 s. View changes, hidden documents, and mode switches cancel observation. Health calls extend the Bridge auto-close grace period.
- AMBOSS guardrails: keep `CardFrame` sandbox/CSP untouched, prevent Cloze spoilers and skip `.ht-amboss-saved`, keep Dry-Run read-only with zero writes, make zero external calls in UI Preview, and exclude credential & cache from exports/Drive/Bridge.
- Preserve full-resolution attachments. Keep the compression toggle removed, validate PNG/GIF magic bytes, and use `ht_<sha256>.<ext>` refs.
- Persist stable media refs. Keep `blob:` URLs in the display layer and preserve original `<img src="...">`, `{{c1::...}}`, `[sound:...]`, and safe inline HTML through Cloze edits.
- Protect structural fields from raw text overwrite: `Occlusion`, `I0`, `One by one`, `ankihub_id`, and MCQ/Match/Word Audio fields.
- Suppress review shortcuts while Edit, Flag, Filter, or Lecture Link is open. Capture-phase `Escape` closes `AnkiImageLightbox` before `AnkiCardEditor`.
- Hidden-mounted `AnkiView` (`isActive={false}`) must suspend listeners, clear overlays, and re-measure `CardFrame` on reactivation to prevent hidden-tab regressions.
- Keep `ankiFrame.ts` opaque `surfaceBg` and `<meta name="color-scheme">` matched (with `neutralizeNearBlackWrappers` and end-of-`<body>` override) to eliminate `#121212` boxes while preserving `.cloze`, `<mark>`, colored mnemonics, and dark `<th>` tables.
- SMLE status tabs classify live retrievability. Due text uses `fsrs.due` and review pips use `fsrs.reps`. Bulk add preserves leading numbers in medical titles (`22q11.2`, `5-Alpha`, `1st Trimester`), deduplicates case-insensitively, and reports the 100-item cap.
- The folio writes only `highYieldNotes` and the existing cloud `updatedAt`. Account or lecture changes cancel pending autosave. Preserve both retrieval modes, four FSRS ratings, and daily linked-habit completion.
- Habits quick filters use the selected day. Weekly adherence comes from elapsed-only `computeElapsedWeekStats()`. Rest and excuses can bridge completions without counting as completions. Future dates never extend halos.
- Pending-only and rate-sorted rows keep their positions across habit taps. Changing the filter, sort, query, or selected day releases the pinned order. Weekly buttons keep a hit-target gap in the compact layout.
- The journal writes only user edits. A day or account switch cancels pending autosave. Snapshots update clean notes while pending drafts retain their text.
- Mount fresh inner forms when `SmleLectureDrawer`, `SmleSettingsDrawer`, `DayDetailDrawer`, or `HabitDrawer` opens.
- Keep drawer anchors fixed during entrance. Animate the inner surface toward its physical edge and honor reduced motion. Keep headings and action footers outside the form scroller, and fall back to `100dvh` when visual viewport measurements are unavailable.
- Keyboard layout uses `.eq-main`, `.eq-form-scroll`, or `.eq-anki-scroll` as the nearest scroll owner. Keep the document fixed and leave caret scrolling during typing to the browser.
- Reserve Apple window-control space only in coarse-pointer standalone, fullscreen, and minimal-ui modes. The TopBar uses left clearance only and overlays use top clearance.

## Exact Verification, Build & Deploy Commands

| Command | Purpose |
| --- | --- |
| `npm run lint` | TypeScript check via `tsc --noEmit`. |
| `node node_modules/eslint/bin/eslint.js --no-cache firestore.rules` | Firestore rules lint. |
| `npm run test:anki` | Anki offline, review, editor, conflict, Bridge lifecycle, and UI regressions. |
| `npm run dev` | Vite dev server on port 3000. |
| `npm run build` | Vite production build to `dist/`. |
| `npm run preview` | Serve the production build locally. |
| `python scripts/test_habits_timeline_browser.py http://127.0.0.1:4173/ --screenshots` | Run Chromium and WebKit touch, color, and overflow regressions against the preview. Screenshots go to `%TEMP%`. |

Run the full discovered test suite with the repo's `tsx` runner.

```powershell
$env:TSX_DISABLE_CACHE='1'; $env:NODE_DISABLE_COMPILE_CACHE='1'; $env:NO_COLOR='1'
$tests = rg --files src -g '*.test.ts' -g '*.test.tsx'
node --import tsx --test --test-reporter=spec @tests
```

Deployment starts with `npm run build` and the generated `dist/` artifact. The checkout has no deploy script or GitHub Actions workflow. The hosting and publish steps are unverified.

## What I Want to Change Next

- Area affected (Habits / SMLE / Anki / Sync / UI): ___
- Goal / Problem to solve: ___
- Specific requirements or constraints: ___
- Screenshots / notes attached (if any): ___
