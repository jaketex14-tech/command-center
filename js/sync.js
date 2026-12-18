/********************************************************************
 * SAFE LOCAL STORAGE, RECOVERY SCANNER, RETENTION & SAFETY BACKUPS
 ********************************************************************/
function stripImagesForLocalFallback(st) {
  try {
    return {
      geminiApiKey: st.geminiApiKey || "",
      filterSettings: st.filterSettings || DEFAULT_FILTER_SETTINGS,
      users: normalizeArray(st.users),
      tasks: normalizeArray(st.tasks).map(function(t) {
        return Object.assign({}, t, {
          images: [],
          notes: normalizeArray(t.notes).map(function(n) {
            return Object.assign({}, n, { images: [] });
          })
        });
      }),
      lastNotification: st.lastNotification || null
    };
  } catch (e) {
    return null;
  }
}

function safeSaveLocalState(key, stateObj) {
  try {
    localStorage.setItem(key, JSON.stringify(stateObj));
    return true;
  } catch (quotaErr) {
    // QuotaExceededError: fall back to photo-stripped cache so cloud sync never crashes
    try {
      const compact = stripImagesForLocalFallback(stateObj);
      if (compact) {
        localStorage.setItem(key, JSON.stringify(compact));
        return true;
      }
    } catch (e2) {}
    return false;
  }
}

function isDemoSeedData(parsedObj) {
  if (!parsedObj) return false;
  const tasks = normalizeArray(parsedObj.tasks);
  for (let i = 0; i < tasks.length; i++) {
    if (tasks[i].id === "t_demo_1" || tasks[i].id === "t_demo_2" || tasks[i].id === "chk_demo_1") {
      return true;
    }
  }
  return false;
}

function scanAllLocalStorageSnapshots() {
  const snapshots = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;
      const raw = localStorage.getItem(key);
      if (!raw || raw[0] !== "{") continue;

      try {
        const parsed = JSON.parse(raw);
        const users = normalizeArray(parsed.users);
        const tasks = normalizeArray(parsed.tasks);
        const hasKey = Boolean(parsed.geminiApiKey && String(parsed.geminiApiKey).trim());

        if (users.length > 0 || tasks.length > 0 || hasKey) {
          snapshots.push({
            storageKey: key,
            isDemo: isDemoSeedData(parsed),
            usersCount: users.length,
            userNames: users.map(function(u) { return u.name; }).join(", "),
            tasksCount: tasks.length,
            taskTitles: tasks.slice(0, 4).map(function(t) { return t.title; }).join(" • "),
            hasGeminiKey: hasKey,
            data: parsed
          });
        }
      } catch (e2) {}
    }
  } catch (e) {}

  snapshots.sort(function(a, b) {
    if (a.isDemo !== b.isDemo) return a.isDemo ? 1 : -1;
    return (b.tasksCount + b.usersCount) - (a.tasksCount + a.usersCount);
  });
  return snapshots;
}

function renderRecoverySnapshots() {
  const container = document.getElementById("recovery-snapshots-list");
  if (!container) return;
  const list = scanAllLocalStorageSnapshots();

  if (list.length === 0) {
    container.innerHTML = '<div style="font-size:13px; color:var(--muted);">No local snapshots found on this device.</div>';
    return;
  }

  container.innerHTML = list.map(function(snap, idx) {
    const tag = snap.isDemo
      ? '<span class="scan-status-pill scan-ignored">Preview Demo Data</span>'
      : '<span class="scan-status-pill scan-accepted">Saved Device Snapshot</span>';
    const keyBadge = snap.hasGeminiKey ? " • Gemini Key Present" : "";
    return '<div class="scan-log-card">' +
      '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">' +
        tag +
        '<span style="font-size:11px; color:var(--muted);">' + escapeHtmlAttr(snap.storageKey) + '</span>' +
      '</div>' +
      '<div style="font-size:13px; color:#60a5fa; font-weight:600; margin-bottom:4px;">' +
        snap.usersCount + ' Users (' + escapeHtmlAttr(snap.userNames || "None") + ') • ' + snap.tasksCount + ' Tasks' + keyBadge +
      '</div>' +
      (snap.taskTitles ? ('<div style="font-size:12px; color:var(--muted); margin-bottom:10px;">Tasks: ' + escapeHtmlAttr(snap.taskTitles) + '</div>') : '') +
      '<button type="button" class="btn btn-success" style="padding:11px; font-size:13px;" onclick="restoreSnapshotByIndex(' + idx + ')">Restore This Snapshot to App &amp; Firebase</button>' +
    '</div>';
  }).join("");
}

async function restoreSnapshotByIndex(idx) {
  if (!isAdminRole(getCurrentUser())) return;
  const list = scanAllLocalStorageSnapshots();
  const chosen = list[idx];
  if (!chosen || !chosen.data) return;

  const d = chosen.data;
  const restoredUsers = normalizeArray(d.users);
  const restoredTasks = normalizeArray(d.tasks).map(normalizeTaskObject);

  state = {
    geminiApiKey: d.geminiApiKey || state.geminiApiKey || "",
    filterSettings: Object.assign({}, DEFAULT_FILTER_SETTINGS, d.filterSettings || state.filterSettings || {}),
    users: restoredUsers.length > 0 ? restoredUsers : state.users,
    tasks: restoredTasks,
    lastNotification: d.lastNotification || null
  };

  if (!state.users.some(function(u) { return u.id === currentUserId; })) {
    currentUserId = state.users[0].id;
    try { localStorage.setItem(SESSION_USER_KEY, currentUserId); } catch (e) {}
  }

  hasCompletedInitialCloudPull = true;
  toggleDropdownPanel("recoveryScanner", false);
  await pushStateToCloud("Snapshot Restored", "Restored " + state.users.length + " users and " + state.tasks.length + " tasks to Firebase.", "ADMINS");
}

function runCompletedTasksMaintenance(tasksList) {
  const now = Date.now();
  let changed = false;
  const kept = [];

  const list = normalizeArray(tasksList);
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    if (!t.completed) {
      kept.push(t);
      continue;
    }

    if (!t.completedTimestamp) {
      t.completedTimestamp = now;
      changed = true;
    }

    const ageMs = now - Number(t.completedTimestamp);

    if (ageMs > TASK_RETENTION_MS) {
      changed = true;
      continue;
    }

    if (ageMs > PHOTO_RETENTION_MS) {
      const imgs = normalizeArray(t.images);
      if (imgs.length > 0) {
        t.images = [];
        t.photosPurged = true;
        changed = true;
      }
      const notes = normalizeArray(t.notes);
      for (let n = 0; n < notes.length; n++) {
        const noteImgs = normalizeArray(notes[n].images);
        if (noteImgs.length > 0) {
          notes[n].images = [];
          notes[n].photosPurged = true;
          changed = true;
        }
      }
      t.notes = notes;
    }

    kept.push(t);
  }

  return { tasks: kept, changed: changed };
}

function loadBestAvailableLocalState() {
  try {
    let bestCandidate = null;
    let recoveredKey = "";

    const allKeys = [SAFETY_BACKUP_KEY, STORAGE_KEY].concat(LEGACY_KEYS);
    for (let i = 0; i < allKeys.length; i++) {
      const raw = localStorage.getItem(allKeys[i]);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.geminiApiKey && !recoveredKey) {
          recoveredKey = parsed.geminiApiKey;
        }
        if (!isDemoSeedData(parsed) && !bestCandidate) {
          bestCandidate = parsed;
        }
      } catch (e2) {}
    }

    if (!bestCandidate) {
      const rawCurrent = localStorage.getItem(STORAGE_KEY);
      if (rawCurrent) bestCandidate = JSON.parse(rawCurrent);
    }

    if (!bestCandidate) {
      return JSON.parse(JSON.stringify(DEFAULT_SHARED_STATE));
    }

    const users = normalizeArray(bestCandidate.users);
    const rawTasks = normalizeArray(bestCandidate.tasks).map(normalizeTaskObject);
    const maint = runCompletedTasksMaintenance(rawTasks);

    return {
      geminiApiKey: bestCandidate.geminiApiKey || recoveredKey || "",
      filterSettings: Object.assign({}, DEFAULT_FILTER_SETTINGS, bestCandidate.filterSettings || {}),
      users: users.length > 0 ? users : DEFAULT_SHARED_STATE.users,
      tasks: maint.tasks,
      lastNotification: bestCandidate.lastNotification || null
    };
  } catch (e) {
    return JSON.parse(JSON.stringify(DEFAULT_SHARED_STATE));
  }
}

/********************************************************************
 * FIREBASE APP, ANONYMOUS AUTH & REAL-TIME DATABASE INSTANCE
 ********************************************************************/
let firebaseAuthSignInPromise = null;
let rtdbActive = false;
let rtdbRef = null;
let pendingWritesCount = 0;
let localMutationSeq = 0;
let pendingRenderAfterTyping = false;

function ensureFirebaseAppInitialized() {
  if (typeof firebase === "undefined") return false;
  if (firebase.apps && firebase.apps.length > 0) return true;

  const webCfg = window.APP_CONFIG && window.APP_CONFIG.FIREBASE_WEB_CONFIG;
  const dbUrl = getFirebaseUrl();
  if (!webCfg || typeof webCfg !== "object" || !webCfg.apiKey) {
    return false;
  }

  const initCfg = Object.assign({}, webCfg);
  if (dbUrl && dbUrl.indexOf("PLACEHOLDER") === -1) {
    initCfg.databaseURL = dbUrl;
  }
  firebase.initializeApp(initCfg);
  return true;
}

function withTimeout(promise, ms) {
  return new Promise(function(resolve, reject) {
    let settled = false;
    const timer = setTimeout(function() {
      if (!settled) {
        settled = true;
        reject(new Error("Timeout after " + ms + "ms"));
      }
    }, ms);
    Promise.resolve(promise).then(function(val) {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(val);
      }
    }, function(err) {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });
  });
}

async function getFirebaseAuthToken() {
  try {
    if (!ensureFirebaseAppInitialized() || typeof firebase.auth !== "function") {
      return null;
    }

    const auth = firebase.auth();
    if (auth.currentUser) {
      return await withTimeout(auth.currentUser.getIdToken(), 4000);
    }

    if (!firebaseAuthSignInPromise) {
      firebaseAuthSignInPromise = auth.signInAnonymously()
        .then(function(cred) {
          return cred && cred.user ? cred.user : auth.currentUser;
        })
        .finally(function() {
          firebaseAuthSignInPromise = null;
        });
    }

    const user = await withTimeout(firebaseAuthSignInPromise, 4000);
    return user ? await withTimeout(user.getIdToken(), 4000) : null;
  } catch (err) {
    console.warn("Firebase anonymous auth skipped/failed:", err);
    return null;
  }
}

function getRealtimeDbInstance() {
  try {
    const dbUrl = getFirebaseUrl();
    if (!dbUrl || dbUrl.indexOf("PLACEHOLDER") !== -1) return null;
    if (!ensureFirebaseAppInitialized() || typeof firebase.database !== "function") return null;
    if (typeof firebase.app === "function" && firebase.apps && firebase.apps.length > 0) {
      const app = firebase.app();
      if (app && typeof app.database === "function") {
        return app.database(dbUrl);
      }
    }
    return firebase.database();
  } catch (e) {
    try {
      return firebase.database();
    } catch (e2) {
      return null;
    }
  }
}

function buildNotificationObject(notifyTitle, notifyBody, targetAudience) {
  if (!notifyTitle || !notifyBody) return null;
  return {
    id: Date.now(),
    title: notifyTitle,
    body: notifyBody,
    target: targetAudience || "ALL",
    actorId: currentUserId
  };
}

function persistLocalStateSnapshot() {
  safeSaveLocalState(STORAGE_KEY, state);
  if (!isDemoSeedData(state) && (state.tasks.length > 0 || state.users.length > 1)) {
    safeSaveLocalState(SAFETY_BACKUP_KEY, state);
  }
}

let hasLegacyCloudTaskKeys = false;

function hasLegacyTaskKeys(rawTasks) {
  if (!rawTasks) return false;
  if (Array.isArray(rawTasks)) {
    return rawTasks.some(Boolean);
  }
  if (typeof rawTasks === "object") {
    const keys = Object.keys(rawTasks);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const item = rawTasks[k];
      if (item && (!item.id || String(item.id) !== k)) {
        return true;
      }
    }
  }
  return false;
}

function normalizeUniqueTasks(rawTasks) {
  if (!rawTasks) return [];
  const byId = {};
  if (Array.isArray(rawTasks)) {
    for (let i = 0; i < rawTasks.length; i++) {
      const t = rawTasks[i];
      if (t && t.id) byId[t.id] = normalizeTaskObject(t);
    }
  } else if (typeof rawTasks === "object") {
    const keys = Object.keys(rawTasks);
    // Process legacy/numeric keys first, then exact task.id keys so ID-keyed updates always win
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const t = rawTasks[k];
      if (t && t.id && String(t.id) !== k) {
        byId[t.id] = normalizeTaskObject(t);
      }
    }
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const t = rawTasks[k];
      if (t && t.id && String(t.id) === k) {
        byId[t.id] = normalizeTaskObject(t);
      }
    }
  }
  return Object.values(byId);
}

function applyRemoteSnapshotData(remoteData) {
  if (!remoteData) {
    hasCompletedInitialCloudPull = true;
    if (!isDemoSeedData(state)) {
      pushStateToCloud();
    }
    return;
  }

  if (!isDemoSeedData(state) && (state.tasks.length > 0 || state.users.length > 1)) {
    safeSaveLocalState(SAFETY_BACKUP_KEY, state);
  }

  const remoteUsers = normalizeArray(remoteData.users);
  const needsTaskKeyMigration = hasLegacyTaskKeys(remoteData.tasks);
  hasLegacyCloudTaskKeys = needsTaskKeyMigration;
  const rawRemoteTasks = normalizeUniqueTasks(remoteData.tasks);
  const maint = runCompletedTasksMaintenance(rawRemoteTasks);
  const preservedKey = remoteData.geminiApiKey || state.geminiApiKey || "";

  // Preserve newest-first ordering when tasks are stored as an ID-keyed object in Firebase
  maint.tasks.sort(function(a, b) {
    return (Number(b.createdTimestamp) || 0) - (Number(a.createdTimestamp) || 0);
  });

  state = {
    geminiApiKey: preservedKey,
    filterSettings: Object.assign({}, DEFAULT_FILTER_SETTINGS, remoteData.filterSettings || state.filterSettings || {}),
    users: remoteUsers.length > 0 ? remoteUsers : state.users,
    tasks: maint.tasks,
    lastNotification: remoteData.lastNotification || null
  };

  hasCompletedInitialCloudPull = true;
  safeSaveLocalState(STORAGE_KEY, state);
  updateSyncIndicator(true);

  if (preservedKey && !remoteData.geminiApiKey) {
    pushPathUpdateToCloud({ geminiApiKey: preservedKey });
  }
  if (maint.changed || needsTaskKeyMigration) {
    hasLegacyCloudTaskKeys = false;
    pushPathUpdateToCloud({ tasks: tasksArrayToMap(state.tasks) });
  }

  const incomingHash = computeStateHash(state);
  if (incomingHash !== lastRenderedHash) {
    if (!isUserTyping() && !isEditModalOpen()) {
      pendingRenderAfterTyping = false;
      renderAll();
    } else {
      pendingRenderAfterTyping = true;
    }
  }

  // Process notification queue + lastNotification so rapid alerts aren't missed
  const notifQueue = normalizeArray(remoteData.notifications);
  if (notifQueue.length > 0) {
    notifQueue.sort(function(a, b) { return (Number(a.id) || 0) - (Number(b.id) || 0); });
    for (let i = 0; i < notifQueue.length; i++) {
      checkAndFireNotification(notifQueue[i], false);
    }
  } else if (state.lastNotification) {
    checkAndFireNotification(state.lastNotification, false);
  }
}

/********************************************************************
 * GRANULAR & FULL CLOUD SYNC (RTDB WEBSOCKET + REST FALLBACK)
 ********************************************************************/
async function pushPathUpdateToCloud(updatesObj, notifyTitle, notifyBody, targetAudience) {
  const notifObj = buildNotificationObject(notifyTitle, notifyBody, targetAudience);
  const payload = Object.assign({}, updatesObj || {});
  payload.lastUpdated = Date.now();

  if (notifObj) {
    state.lastNotification = notifObj;
    payload.lastNotification = notifObj;
    payload["notifications/" + notifObj.id] = notifObj;
  }

  localMutationSeq++;
  persistLocalStateSnapshot();
  renderAll();

  if (notifObj) {
    checkAndFireNotification(notifObj, true);
  }

  const dbUrl = getFirebaseUrl();
  if (!dbUrl || dbUrl.indexOf("PLACEHOLDER") !== -1) return;

  if (!hasCompletedInitialCloudPull) {
    await pullStateFromCloud();
    return;
  }

  pendingWritesCount++;
  try {
    const db = getRealtimeDbInstance();
    if (rtdbActive && db) {
      await getFirebaseAuthToken();
      await db.ref("command_center").update(payload);
      updateSyncIndicator(true);
      return;
    }

    const authToken = await getFirebaseAuthToken();
    const patchUrl = dbUrl + "/command_center.json" + (authToken ? ("?auth=" + encodeURIComponent(authToken)) : "");
    const res = await fetch(patchUrl, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error("Sync PATCH HTTP " + res.status);
    updateSyncIndicator(true);
  } catch (err) {
    updateSyncIndicator(false);
  } finally {
    pendingWritesCount = Math.max(0, pendingWritesCount - 1);
  }
}

async function saveTaskToCloud(taskObj, notifyTitle, notifyBody, targetAudience) {
  if (!taskObj || !taskObj.id) return;
  const updates = {};
  updates["tasks/" + taskObj.id] = normalizeTaskObject(taskObj);
  await pushPathUpdateToCloud(updates, notifyTitle, notifyBody, targetAudience);
}

async function removeTaskFromCloud(taskId, notifyTitle, notifyBody, targetAudience) {
  if (!taskId) return;
  if (hasLegacyCloudTaskKeys) {
    hasLegacyCloudTaskKeys = false;
    await pushPathUpdateToCloud({ tasks: tasksArrayToMap(state.tasks) }, notifyTitle, notifyBody, targetAudience);
    return;
  }
  const updates = {};
  updates["tasks/" + taskId] = null;
  await pushPathUpdateToCloud(updates, notifyTitle, notifyBody, targetAudience);
}

async function saveUsersToCloud(notifyTitle, notifyBody, targetAudience) {
  await pushPathUpdateToCloud({ users: normalizeArray(state.users) }, notifyTitle, notifyBody, targetAudience);
}

async function saveFilterSettingsToCloud(notifyTitle, notifyBody, targetAudience) {
  await pushPathUpdateToCloud({ filterSettings: getFilterSettings() }, notifyTitle, notifyBody, targetAudience);
}

async function saveGeminiKeyToCloud(notifyTitle, notifyBody, targetAudience) {
  await pushPathUpdateToCloud({ geminiApiKey: state.geminiApiKey || "" }, notifyTitle, notifyBody, targetAudience);
}

async function pushStateToCloud(notifyTitle, notifyBody, targetAudience) {
  const notifObj = buildNotificationObject(notifyTitle, notifyBody, targetAudience);
  if (notifObj) {
    state.lastNotification = notifObj;
  }

  localMutationSeq++;
  persistLocalStateSnapshot();
  renderAll();

  if (notifObj) {
    checkAndFireNotification(notifObj, true);
  }

  const dbUrl = getFirebaseUrl();
  if (!dbUrl || dbUrl.indexOf("PLACEHOLDER") !== -1) return;

  if (!hasCompletedInitialCloudPull) {
    await pullStateFromCloud();
    return;
  }

  const cloudPayload = {
    geminiApiKey: state.geminiApiKey || "",
    filterSettings: getFilterSettings(),
    users: normalizeArray(state.users),
    tasks: tasksArrayToMap(state.tasks),
    lastNotification: state.lastNotification || null,
    lastUpdated: Date.now()
  };

  pendingWritesCount++;
  try {
    const db = getRealtimeDbInstance();
    if (rtdbActive && db) {
      await getFirebaseAuthToken();
      await db.ref("command_center").set(cloudPayload);
      updateSyncIndicator(true);
      return;
    }

    const authToken = await getFirebaseAuthToken();
    const putUrl = dbUrl + "/command_center.json" + (authToken ? ("?auth=" + encodeURIComponent(authToken)) : "");
    const res = await fetch(putUrl, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cloudPayload)
    });
    if (!res.ok) throw new Error("Sync PUT HTTP " + res.status);
    updateSyncIndicator(true);
  } catch (err) {
    updateSyncIndicator(false);
  } finally {
    pendingWritesCount = Math.max(0, pendingWritesCount - 1);
  }
}

async function pullStateFromCloud() {
  const dbUrl = getFirebaseUrl();
  if (!dbUrl || dbUrl.indexOf("PLACEHOLDER") !== -1) {
    hasCompletedInitialCloudPull = true;
    updateSyncIndicator(false);
    return;
  }

  // Never let a background pull overwrite in-flight local edits
  if (pendingWritesCount > 0) return;
  const seqBeforePull = localMutationSeq;

  try {
    const authToken = await getFirebaseAuthToken();
    const getUrl = dbUrl + "/command_center.json?t=" + Date.now() + (authToken ? ("&auth=" + encodeURIComponent(authToken)) : "");
    const res = await fetch(getUrl);
    if (!res.ok) throw new Error("Sync HTTP error");
    const remoteData = await res.json();

    // Discard stale pull if user mutated state while GET was in flight
    if (seqBeforePull !== localMutationSeq || pendingWritesCount > 0) return;

    applyRemoteSnapshotData(remoteData);
  } catch (err) {
    updateSyncIndicator(false);
  }
}

async function startCloudSyncLoop() {
  clearInterval(cloudPollTimer);
  const dbUrl = getFirebaseUrl();
  if (!dbUrl || dbUrl.indexOf("PLACEHOLDER") !== -1) {
    hasCompletedInitialCloudPull = true;
    updateSyncIndicator(false);
    return;
  }

  // Always start with an immediate REST pull + fallback timer so users/tasks load right away
  startRestFallbackPolling();

  // Upgrade to Real-time Firebase RTDB WebSocket listener once live data flows
  const db = getRealtimeDbInstance();
  if (!db) return;

  try {
    await getFirebaseAuthToken();
    if (rtdbRef) {
      rtdbRef.off();
    }
    rtdbRef = db.ref("command_center");

    db.ref(".info/connected").on("value", function(snap) {
      const isConn = Boolean(snap.val());
      if (rtdbActive) {
        updateSyncIndicator(isConn);
      }
    });

    rtdbRef.on("value", function(snapshot) {
      if (!rtdbActive) {
        rtdbActive = true;
        // Switch interval to lightweight Android capture polling now that WebSocket is live
        clearInterval(cloudPollTimer);
        cloudPollTimer = setInterval(function() {
          if (!document.hidden && !isUserTyping() && !isEditModalOpen()) {
            pollNativePhoneCaptures(false);
          }
        }, 5000);
      }
      if (pendingWritesCount > 0) return;
      applyRemoteSnapshotData(snapshot.val());
    }, function(err) {
      console.warn("RTDB listener error, keeping REST polling:", err);
      rtdbActive = false;
      startRestFallbackPolling();
    });
  } catch (e) {
    console.warn("RTDB setup skipped, keeping REST polling:", e);
    rtdbActive = false;
  }
}

function startRestFallbackPolling() {
  clearInterval(cloudPollTimer);
  pullStateFromCloud();
  cloudPollTimer = setInterval(function() {
    if (document.hidden) return;
    pullStateFromCloud();
    if (!isUserTyping() && !isEditModalOpen()) {
      pollNativePhoneCaptures(false);
    }
  }, 5000);
}

// Resume cleanly when returning to foreground or finishing typing
document.addEventListener("visibilitychange", function() {
  if (!document.hidden) {
    if (!rtdbActive) {
      pullStateFromCloud();
    }
    if (typeof pollNativePhoneCaptures === "function" && !isUserTyping() && !isEditModalOpen()) {
      pollNativePhoneCaptures(false);
    }
  }
});

document.addEventListener("focusout", function() {
  if (pendingRenderAfterTyping) {
    setTimeout(function() {
      if (!isUserTyping() && !isEditModalOpen() && pendingRenderAfterTyping) {
        pendingRenderAfterTyping = false;
        renderAll();
      }
    }, 150);
  }
});

function updateSyncIndicator(isOnline) {
  const dot = document.getElementById("sync-dot");
  const txt = document.getElementById("sync-status-text");
  const timeEl = document.getElementById("sync-time");
  const dbUrl = getFirebaseUrl();
  if (!dot || !txt || !timeEl) return;
  if (isOnline && dbUrl && dbUrl.indexOf("PLACEHOLDER") === -1) {
    dot.className = "sync-indicator online";
    txt.textContent = rtdbActive ? "Live Cloud Sync" : "Cloud Synchronized";
    timeEl.textContent = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } else {
    dot.className = "sync-indicator";
    txt.textContent = "Offline Mode";
  }
}

function showBanner(title, body) {
  const banner = document.getElementById("push-banner");
  document.getElementById("push-title").textContent = title;
  document.getElementById("push-body").textContent = body;
  banner.style.display = "flex";
  clearTimeout(window._pushTimer);
  window._pushTimer = setTimeout(hidePush, 6000);
}

function checkAndFireNotification(notifObj, isLocalAction) {
  if (!notifObj || !notifObj.id) return;
  const lastSeenId = Number(localStorage.getItem(LAST_NOTIF_KEY) || 0);
  if (notifObj.id <= lastSeenId) return;

  try { localStorage.setItem(LAST_NOTIF_KEY, String(notifObj.id)); } catch (e) {}

  const user = getCurrentUser();
  if (!user) return;

  // Don't buzz a user's secondary device for their own action
  if (!isLocalAction && notifObj.actorId && notifObj.actorId === user.id) {
    return;
  }

  const targets = normalizeArray(notifObj.target);
  const isTargetedToMe =
    notifObj.target === "ALL" ||
    targets.indexOf(user.id) !== -1 ||
    notifObj.target === user.id ||
    (notifObj.target === "ADMINS" && isAdminRole(user)) ||
    (notifObj.target === "MANAGERS" && isDelegatorOrAdminRole(user));

  if (!isTargetedToMe && !isLocalAction) return;

  showBanner(notifObj.title, notifObj.body);

  if (typeof isPushActiveOnThisDevice === "function" && isPushActiveOnThisDevice()) {
    return;
  }

  try {
    if (window.AndroidNative && typeof window.AndroidNative.sendNotification === "function") {
      window.AndroidNative.sendNotification(notifObj.title, notifObj.body);
      return;
    }
  } catch (e) {}

  if ("Notification" in window && Notification.permission === "granted") {
    new Notification(notifObj.title, { body: notifObj.body });
  }
}

function hidePush() {
  document.getElementById("push-banner").style.display = "none";
}