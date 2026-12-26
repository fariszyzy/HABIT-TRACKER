# إيقاع — Project Context

## Project Overview & Design Language

- Personal Arabic RTL PWA using React 19, TypeScript, Vite, and Tailwind v4.
- Light surface `#f6f3ed` and dark surface `#202120` (with `#2b2c2b` cards, `#262726` nested surfaces, and `#353633` tiles/table headers) in `src/index.css`; 3-way theme toggle (`فاتح` / `داكن` / `النظام`) in `useThemeMode.ts` and `TopBar.tsx` with zero-flash boot in `index.html`.
- Pure Focus Mode (`وضع التركيز`) hides TopBar and page chrome, leaving only focused content plus floating `إنهاء التركيز`.
- Desktop, iPad, and mobile target: 0 px page-level horizontal overflow. Measure after layout changes.
- `src/App.tsx` wires the three tabs, their stores, the linked SMLE habit, and the dismissible Drive alert.
- `src/main.tsx` boots React. `vite.config.ts` configures the installable PWA and production assets.

| Tab | Main interactions |
| --- | --- |
| العادات | Unified weekly rhythm matrix in `HabitMatrixBoard`, compact bronze `WeeklyHeroSummary`, and a separate upcoming strip. |
| مراجعة SMLE | FSRS lecture retrieval, compact daily goal ring and exam countdown, priority-grouped List (default) and Grid queue. |
| أنكي | Offline-first review with vertically stacked card and Extra content, review controls, and sync settings. |

- Habits: `DayDetailDrawer` supports freeze, inline status edits, and the day journal.
- Habits: `HabitDrawer` shows a live rhythm preview, build/quit types, four cadence modes, and collapsed optional accordions.
- Habits: Completing the linked SMLE activity can automatically complete its habit.
- SMLE: `SmleLectureDrawer` combines Single and Bulk add. `SmleRetrievalModal` handles rating and review details.
- SMLE: `SmleSettingsDrawer` provides the LTR Desired Retention slider and JSON export/import. Keep the header focused on SMLE.
- Anki: Basic, Cloze/AnKing Cloze, Word with audio, Image Occlusion, MCQ, and Match.
- Anki: Multi-Cloze / `One by one` Answer Reveal defaults to uncovered blanks (Question side strictly covered), opaque `surfaceBg` + end-of-`<body>` override + `neutralizeNearBlackWrappers` + matching `<meta name="color-scheme">` in `ankiFrame.ts` / `AnkiRichCard.tsx` (eliminating `#121212` boxes while preserving `.cloze`, `<mark>`, colored mnemonics, and dark `<th>` tables), RTL `<select>` chevron spacing, two-stage Undo (`Z`), Dry-Run (وضع التجربة) in تصفية, and flags `0–7` (zero clears).
- Anki: `AnkiCardEditor` exposes editable note fields, collapses empty auxiliary fields, and preserves full-resolution attachments.
- Anki: Per-field Arabic attach controls accept drag/drop and `Ctrl+V`. Live thumbnails open `AnkiImageLightbox` for zoom.
- Anki: `AnkiSettingsView` handles profiles, deck scope, sync status, and connection controls.
- Anki: Controlled AMBOSS hover/tap pop-ups with instant prefetch, local LRU cache, optional front-side toggle, full-width diagram framing + click-to-zoom `AnkiImageLightbox` (`referrerPolicy="no-referrer"`), and safe append-only Save-to-Card.

## Verified Codebase Map

| File | Responsibility |
| --- | --- |
| `src/components/TopBar.tsx` | App navigation and theme controls. |
| `src/components/WeeklyHeroSummary.tsx` | Weekly summary and navigation. |
| `src/components/HabitMatrixBoard.tsx` | Weekly matrix, filters, ordering, and upcoming strip. |
| `src/components/DayDetailDrawer.tsx` | Daily habit actions, freeze, and journal. |
| `src/components/HabitDrawer.tsx` | Habit form, cadence controls, and rhythm preview. |
| `src/components/TimelineView.tsx` | Redesigned timelines with active/upcoming horizontal rails and open margin-grouped ledger (**Option 03 — التصنيف في الهامش**, zero collapsed `<details>`). |
| `src/components/MonthlyInsightsSection.tsx` | Monthly rhythm ring banner, graphite dark calendar heatmap, and flat top-4 `أقوى سلاسل الالتزام` rows. |
| `src/components/UnifiedSettingsView.tsx` | Unified 4-category settings (`عام والمظهر`, `العادات والتذكيرات`, `مراجعة SMLE`, `أنكي و AMBOSS`); replaces standalone `المزامنة` tab in `TopBar` with contextual deep-links from Anki, SMLE, and Drive alert. |
| `src/components/SyncView.tsx` | Habit cloud sign-in and local data migration UI. |
| `src/components/SmleView.tsx` | Lecture queue, priority display, goal, and exam countdown. |
| `src/components/SmleLectureDrawer.tsx` | Lecture create/edit and bulk title parsing. |
| `src/components/SmleSettingsDrawer.tsx` | Scheduling settings and JSON import/export. |
| `src/components/SmleRetrievalModal.tsx` | Retrieval session inputs and FSRS rating previews. |
| `src/components/DatePickerField.tsx` | Shared date input. |
| `src/components/AnkiView.tsx` | Review session UI, keyboard handling, filters, flags, and Undo. |
| `src/components/AnkiRichCard.tsx` | Rich card rendering, media, and interactive review content. |
| `src/components/AnkiCardEditor.tsx` | Note-field editing and attachment previews. |
| `src/components/AnkiImageLightbox.tsx` | Enlarged image viewing and zoom. |
| `src/components/AnkiAmbossPopover.tsx` | Controlled AMBOSS term definition pop-up and Save-to-Card UI. |
| `src/components/AnkiIoViewer.tsx` | Image Occlusion review. |
| `src/components/AnkiIoEditor.tsx` | Image Occlusion mask editing. |
| `src/components/AnkiAddNoteModal.tsx` | New Anki note creation. |
| `src/components/AnkiDeckPicker.tsx` | Deck tree selection. |
| `src/components/AnkiSettingsView.tsx` | Anki connection, sync, and profile settings UI. |
| `src/components/PWAInstallButton.tsx` | Installation and offline status UI. |
| `src/components/ErrorBoundary.tsx` | React render error fallback. |
| `src/hooks/useHabitStore.ts` | Habit state, local persistence, cloud subscriptions, and mutations. |
| `src/hooks/useSmleStore.ts` | Lecture/settings state, persistence, review submission, and import. |
| `src/hooks/useAnkiStore.ts` | Profiles, review queue, sync, edits, and simulation guards. |
| `src/hooks/useHabitReminders.ts` | Habit reminder handling. |
| `src/hooks/useThemeMode.ts` | Theme state and persistence. |
| `src/hooks/usePWAInstall.ts` | Browser install prompt and online status hooks. |
| `src/lib/firebase.ts` | Shared Firebase initialization. |
| `src/lib/firestoreStore.ts` | Habit, log, freeze, and journal cloud operations. |
| `src/lib/smleFirestoreStore.ts` | Lecture/settings validation, subscriptions, and cloud writes. |
| `src/lib/fsrs.ts` | SMLE scheduling, retention, rating previews, and queue priority. |
| `src/lib/ankiDb.ts` | IndexedDB profiles, snapshots, media, and pending events. |
| `src/lib/ankiConnect.ts` | Bridge health, deck listing, snapshot download, and Drive ingestion trigger. |
| `src/lib/ankiSync.ts` | Bridge synchronization, event upload, and incoming changes. |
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
| `src/lib/ankiDeckTree.ts` | Deck hierarchy, search, and selection helpers. |
| `src/lib/ankiExport.ts` | Emergency pending-event export. |
| `src/lib/ankiAmboss.ts` | AMBOSS term parsing, HTML helpers, and safe append-only save logic. |
| `src/lib/ankiAmbossClient.ts` | AMBOSS API client, prefetching, and local LRU definition cache. |
| `src/lib/pwaUpdate.ts` | Service worker update checks and shell refresh. |
| `src/utils/habitEngine.ts` | Calendar math, cadence, logs, streaks, and analytics. |
| `src/utils/habitIcons.tsx` | Habit icon catalog and resolution. |
| `src/utils/arabicGrammar.ts` | Arabic count and plural formatting. |
| `src/utils/seedData.ts` | Deterministic sample habit data. |
| `src/utils/smleSeedData.ts` | Deterministic sample lecture data. |
| `src/types/habit.ts` | Habit, cadence, log, and analytics types. |
| `src/types/smle.ts` | Lectures, settings, FSRS state, and linked-habit contract. |
| `src/types/anki.ts` | Snapshots, note fields, flags, queued events, and sync contracts. |

## Data Persistence, Sync & Related Repos

- Habits use local storage for habits, logs, freezes, and notes. Signed-in cloud operations use Firestore.
- SMLE uses local storage for lectures and settings, with separate Firestore subscriptions and writes for signed-in users.
- Anki uses profile-scoped IndexedDB for offline review, cached media, and pending events.
- PC Bridge (`D:\HOME\06_Server\anki-sync-bridge`) is a separate repo. Changes there require an explicit request.
- The Bridge provides two-way desktop Anki RPC sync. Browser events go up and collection changes come back.
- Browser Google Drive OAuth (رفع المتصفح) queues pending changes remotely. The PC-side DrivePoller (دمج الحاسوب التلقائي) ingests them.
- The app shell shows a slim dismissible Drive alert when pending changes need attention.
- Related setup history lives in `D:\HOME\06_Server\FARIS-Docs\CHANGELOG.md`.

## Critical Invariants ("Do Not Break" Guardrails)

- Dry-Run (وضع التجربة) and UI Preview Mode must make zero writes to IndexedDB, the Bridge, or Drive.
- AMBOSS guardrails: keep `CardFrame` sandbox/CSP untouched, prevent Cloze spoilers and skip `.ht-amboss-saved`, keep Dry-Run read-only with zero writes, make zero external calls in UI Preview, and exclude credential & cache from exports/Drive/Bridge.
- Preserve full-resolution attachments. Keep the compression toggle removed, validate PNG/GIF magic bytes, and use `ht_<sha256>.<ext>` refs.
- Persist stable media refs. Keep `blob:` URLs in the display layer and preserve original `<img src="...">`, `{{c1::...}}`, `[sound:...]`, and safe inline HTML through Cloze edits.
- Protect structural fields from raw text overwrite: `Occlusion`, `I0`, `One by one`, `ankihub_id`, and MCQ/Match/Word Audio fields.
- Suppress review shortcuts while Edit, Flag, Filter, or Lecture Link is open. Capture-phase `Escape` closes `AnkiImageLightbox` before `AnkiCardEditor`.
- Hidden-mounted `AnkiView` (`isActive={false}`) must suspend listeners, clear overlays, and re-measure `CardFrame` on reactivation to prevent hidden-tab regressions.
- Keep `ankiFrame.ts` opaque `surfaceBg` and `<meta name="color-scheme">` matched (with `neutralizeNearBlackWrappers` and end-of-`<body>` override) to eliminate `#121212` boxes while preserving `.cloze`, `<mark>`, colored mnemonics, and dark `<th>` tables.
- Bulk SMLE add preserves leading numbers in medical titles (`22q11.2`, `5-Alpha`, `1st Trimester`), deduplicates case-insensitively, and reports the 100-item cap.
- Habits Today filters use `currentWeekStats` when navigating past or future weeks. Keep active habits out of the upcoming strip.
- Mount fresh inner forms when `SmleLectureDrawer`, `SmleSettingsDrawer`, `DayDetailDrawer`, or `HabitDrawer` opens.

## Exact Verification, Build & Deploy Commands

Run from repo root. Script names below are defined in `package.json`.

| Command | Purpose |
| --- | --- |
| `npm run lint` | TypeScript check via `tsc --noEmit`. |
| `npm run test:anki` | Anki cloze, offline, IO, preview, scheduler, deck tree, and UI tests. |
| `npm run dev` | Vite dev server on port 3000. |
| `npm run build` | Vite production build to `dist/`. |
| `npm run preview` | Serve the production build locally. |

Run FSRS, Habits, and SMLE tests directly with the repo's `tsx` runner:

```powershell
npx --no-install tsx --test src/lib/fsrs.test.ts src/utils/habitEngine.test.ts src/components/HabitsUiPhase4.test.tsx src/components/SmleUiPhase3.test.tsx
```

Deployment starts with `npm run build` and the generated `dist/` artifact. The checkout has no deploy script or GitHub Actions workflow. The hosting and publish steps are unverified.

## What I Want to Change Next

- Area affected (Habits / SMLE / Anki / Sync / UI): ___
- Goal / Problem to solve: ___
- Specific requirements or constraints: ___
- Screenshots / notes attached (if any): ___
