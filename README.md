# Command Center (Upgraded)

Standalone task delegation PWA and native Android APK with real-time Firebase sync, AI Vision material-list scanning, partial delivery tracking, and unified push notifications.

## Included Upgrades

### Inter-Device Sync & Performance
- **Real-time Firebase RTDB WebSocket sync** (`firebase-database-compat.js`) replacing 3.5-second full-database polling, with automatic REST fallback that pauses when backgrounded.
- **Granular per-task writes** (`tasks/{taskId}`) so simultaneous edits on different tasks no longer overwrite each other, plus an in-flight mutation guard so stale pulls never clobber local taps.
- **Safe `localStorage` quota fallback** (`safeSaveLocalState`) so photo-heavy workspaces never throw `QuotaExceededError` or silently halt cloud sync.
- **Notification queue** (`/command_center/notifications/{id}`) alongside `lastNotification` (keeping `dispatchCommandCenterPush` compatible) with self-notification suppression across secondary devices.
- **Unified offline-capable Service Worker** (`firebase-messaging-sw.js`) combining build-versioned app-shell caching with FCM background push handling.
- **Removed duplicate Firebase SDK script loads** in `index.html` and scoped DOM re-renders to the active tab with lazy image decoding.

### Native Android APK & CI/CD
- Fixed first-time WebRTC live camera permission handoff (`pendingWebPermissionRequest` in `MainActivity.java`).
- Independent runtime permission checks for `POST_NOTIFICATIONS`, `READ_CALENDAR`, and `CAMERA` across Android 6–14+.
- Wired Android Back button (`window.handleAndroidBack()`) to close modals and return to Tasks instead of exiting the app.
- Enabled `LOAD_DEFAULT` WebView caching for faster cold starts, throttled calendar queries to 5 minutes, synchronized `CaptureService` queue access, and pruned `seen_cal_ids`.
- Added Gradle and npm caching to `.github/workflows/build.yml`.

### Field Usability & Security
- Removed pre-filled `1234` login PIN, masked PINs in Settings with Show/Hide toggle, and added inline **Update PIN** controls.
- Added task search bar, **Urgent / Overdue** quick-filter chip, newest-first completed task sorting, Enter/Escape keyboard support, and confirmation before completing tasks with unchecked items.
- Preserved unsaved task note drafts across background syncs and photo staging.
- Added iOS safe-area insets (`viewport-fit=cover`, `env(safe-area-inset-*)`), double-submit button locks, single-quote HTML attribute escaping, stale overnight calendar reset, and Gemini Vision fast-fail on 401/403/429 errors.

## How to Apply
1. Extract `command-center-upgraded.zip` directly into the root of your `command-center` repository, overwriting existing files.
2. Commit and push to `main` — GitHub Actions will automatically deploy the updated PWA to GitHub Pages and build the new Android APK release.

## Optional Firebase Console Follow-Ups (Not Required to Deploy)
- **Firebase Storage for Photos:** Once Firebase Storage is enabled in your Firebase Console, task/note images can be migrated from Base64 strings to Storage download URLs for even smaller database payloads.
- **Server-Side PIN Auth & Gemini Proxy:** Moving PIN verification and Gemini Vision requests into Cloud Functions removes plaintext PINs and the Gemini API key from client devices entirely.
