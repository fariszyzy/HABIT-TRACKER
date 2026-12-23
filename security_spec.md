# Security Specification — Iqa' Habit Tracker

## 1. Data Invariants
1. Every document under `/users/{userId}` and its subcollections (`habits`, `logs`, `dayNotes`, `smleLectures`, `smleSettings`) is strictly private to `request.auth.uid == userId`.
2. Writes require an authenticated user with `request.auth.token.email_verified == true`.
3. Every `Habit`, `DayNote`, `SmleLecture`, and `SmleSettings` document requires an existing parent `/users/{userId}` document.
4. Every `HabitLog` requires an existing parent `/users/{userId}/habits/{habitId}` document and `logId` must equal `habitId + '_' + dateKey`.
5. `ownerId`, `createdAt` (and `createdAtKey` on lectures) are immutable after creation; `createdAt` on create and `updatedAt` on create/update must equal `request.time`.
6. All strings have explicit `.size()` bounds and regex validation; `weekdays` is bounded to `<= 7` and restricted via `.hasOnly([0, 1, 2, 3, 4, 5, 6])`; `reviewHistory` is bounded to `<= 100` with element schema validation; `fsrs` map keys and ranges are strictly validated; `smleSettings` is restricted to singleton `docId == 'config'` with bounded `desiredRetention` (`0.70..0.97`) and `maxInterval` (`30..365`).

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Identity Spoofing on Habit/Lecture Create**: `ownerId: "victim-uid"` while authenticated as `"attacker-uid"`.
2. **Cross-User Read (PII Isolation)**: Reading `/users/victim-uid` or `/users/victim-uid/smleLectures/l1` as `"attacker-uid"`.
3. **Unverified Email Write**: Creating a habit or lecture with `email_verified: false`.
4. **Shadow Ghost Field Injection**: Creating a habit or lecture with extra key `isAdmin: true`.
5. **Client Timestamp Forgery**: Setting `createdAt` to a past timestamp instead of `request.time`.
6. **Immutable Field Tampering**: Updating `ownerId`, `createdAt`, or `createdAtKey` on an existing document.
7. **Orphaned Log Write**: Creating `/users/u1/logs/nonexistent_2026-12-22` referencing a habit that does not exist.
8. **ID Poisoning**: Creating a habit/lecture with an ID containing slashes/spaces or > 128 characters, or writing `smleSettings/evil` instead of `config`.
9. **Resource Exhaustion (Oversized Title/Notes/History)**: Creating a lecture with `title > 120`, `highYieldNotes > 3000`, or `reviewHistory.size() > 100`.
10. **Array Element Poisoning**: Creating a habit with `weekdays: [0, 99, "mon"]` or a lecture with invalid `reviewHistory[0].rating: 99`.
11. **Out-of-Range FSRS Config**: Setting `desiredRetention: 1.5` or `maxInterval: 9999` in `smleSettings/config`.
12. **Unscoped List Enumeration**: Listing `/users/victim-uid/habits` or `/users/victim-uid/smleLectures` as `"attacker-uid"`.
