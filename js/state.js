let hasCompletedInitialCloudPull = false;
let state = JSON.parse(JSON.stringify(DEFAULT_SHARED_STATE));
let lastRenderedHash = "";
let currentUserId = localStorage.getItem(SESSION_USER_KEY) || null;
let activeTab = "tasks";
let adminFilterUserId = "ALL";
let taskSortMode = "priority_date";
let taskSearchQuery = "";
let urgentOverdueOnly = false;
let expandedTaskIds = {};
let creatorSelectedUsers = [];
let creatorUrgent = false;
let triageCreatorUrgent = false;
let triageSelections = {};
let cloudPollTimer = null;
let activePhotoScanPromise = null;
let preferredWorkingModel = localStorage.getItem(PREFERRED_MODEL_KEY) || null;
let revealedPinUserIds = {};

let triagePendingPhotos = [];
let creatorPendingPhotos = [];

// Task Note Drafts, Photos & Live Camera State
let noteDraftText = {};
let notePendingPhotos = {};
let notePhotoSourceOpen = {};
let activeNotePhotoTaskId = null;
let activeCameraStream = null;
let currentCameraFacingMode = "environment";

// Edit Modal Draft State
let editingTaskId = null;
let editDraftChecklist = [];
let editDraftAssignees = [];
let editDraftPhotos = [];
let editDraftUrgent = false;

let dropdownState = {
  triageCreator: false,
  taskCreator: false,
  completedTasks: false,
  recoveryScanner: false,
  addUser: false,
  geminiKey: false,
  captureRules: false,
  scanLog: false
};

const ON_IT_DURATION_MS = 4 * 60 * 60 * 1000;

/********************************************************************
 * ROLE HIERARCHY HELPERS (ADMIN > DELEGATOR > CREW)
 ********************************************************************/
function isAdminRole(user) {
  return Boolean(user && user.role === "admin");
}

function isDelegatorOrAdminRole(user) {
  return Boolean(user && (user.role === "admin" || user.role === "delegator"));
}

function getRoleDisplayLabel(role) {
  if (role === "admin") return "Admin";
  if (role === "delegator") return "Delegator";
  return "Crew";
}

function getRoleBadgeClass(role) {
  if (role === "admin") return "role-admin";
  if (role === "delegator") return "role-delegator";
  return "role-member";
}

/********************************************************************
 * SHARED DATA & DOM UTILITIES
 ********************************************************************/
function normalizeArray(val) {
  if (!val) return [];
  if (Array.isArray(val)) return val.filter(Boolean);
  if (typeof val === "object") return Object.values(val).filter(Boolean);
  return [];
}

function tasksArrayToMap(tasksList) {
  const list = normalizeArray(tasksList);
  const map = {};
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    if (t && t.id) {
      map[t.id] = t;
    }
  }
  return map;
}

function escapeHtmlAttr(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function cleanBulletPrefix(line) {
  return String(line || "")
    .trim()
    .replace(/^(?:[•*▪▫‣⁃]+|\-\s+|\d+[\.\)]\s+)\s*/, "")
    .trim();
}

function isLikelyBulletOrQuantityLine(rawLine) {
  const s = String(rawLine || "").trim();
  if (/^[•*▪▫‣⁃\-]/.test(s)) return true;
  if (/^\d+\s*(?:x\b|-|\s+[a-zA-Z0-9"'])/i.test(s)) return true;
  return false;
}

function isUserTyping() {
  const el = document.activeElement;
  if (!el) return false;
  const tag = (el.tagName || "").toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(el.isContentEditable);
}

function isEditModalOpen() {
  const modal = document.getElementById("edit-modal");
  return Boolean(modal && !modal.classList.contains("hidden"));
}

function syncBodyModalLock() {
  const modalIds = ["edit-modal", "image-viewer-modal", "camera-capture-modal", "confirm-modal"];
  const anyOpen = modalIds.some(function(id) {
    const el = document.getElementById(id);
    return Boolean(el && !el.classList.contains("hidden"));
  });
  document.body.classList.toggle("modal-open", anyOpen);
}

function computeStateHash(st) {
  try {
    return JSON.stringify({
      k: st.geminiApiKey || "",
      f: st.filterSettings || {},
      u: st.users || [],
      t: st.tasks || []
    });
  } catch (e) {
    return String(Date.now());
  }
}

function getFilterSettings() {
  return Object.assign({}, DEFAULT_FILTER_SETTINGS, state.filterSettings || {});
}

function normalizeActiveWorkersMap(val) {
  const out = {};
  if (!val || typeof val !== "object" || Array.isArray(val)) return out;
  const keys = Object.keys(val);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const ts = Number(val[k]);
    if (k && isFinite(ts) && ts > 0) {
      out[k] = ts;
    }
  }
  return out;
}

function getActiveWorkerIds(task) {
  if (!task || task.completed) return [];
  const map = normalizeActiveWorkersMap(task.activeWorkers);
  const now = Date.now();
  return Object.keys(map).filter(function(uid) {
    return (now - map[uid]) < ON_IT_DURATION_MS;
  });
}

function isUserActiveOnTask(task, userId) {
  if (!task || !userId || task.completed) return false;
  const map = normalizeActiveWorkersMap(task.activeWorkers);
  const ts = map[userId];
  return Boolean(ts && (Date.now() - ts) < ON_IT_DURATION_MS);
}

function getHighlightedWorkerIds(task) {
  if (!task) return [];
  if (task.completed) {
    return normalizeArray(task.workedBy);
  }
  return getActiveWorkerIds(task);
}

function formatOnItTimeLeft(task, userId) {
  if (!task || !userId || task.completed) return "";
  const map = normalizeActiveWorkersMap(task.activeWorkers);
  const ts = map[userId];
  if (!ts) return "";
  const remainingMs = ON_IT_DURATION_MS - (Date.now() - ts);
  if (remainingMs <= 0) return "";
  const totalMins = Math.ceil(remainingMs / 60000);
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs > 0 && mins > 0) return hrs + "h " + mins + "m";
  if (hrs > 0) return hrs + "h";
  return mins + "m";
}

function normalizeTaskObject(t) {
  const dueDate = t.dueDate || getTodayIso();
  const duePeriod = (t.duePeriod === "PM") ? "PM" : "AM";
  const normalizedNotes = normalizeArray(t.notes).map(function(n) {
    return Object.assign({}, n, {
      images: normalizeArray(n.images)
    });
  });
  const normalizedChecklist = normalizeArray(t.checklist).map(function(item) {
    return Object.assign({}, item, {
      done: Boolean(item.done),
      doneBy: item.doneBy || null,
      delivered: Boolean(item.delivered),
      deliveredBy: item.deliveredBy || null,
      deliveredAt: item.deliveredAt || null
    });
  });
  return Object.assign({}, t, {
    urgent: Boolean(t.urgent),
    dueDate: dueDate,
    duePeriod: duePeriod,
    due: t.due || formatFriendlyDueLabel(dueDate, duePeriod, "Today"),
    assignedTo: normalizeArray(t.assignedTo),
    activeWorkers: normalizeActiveWorkersMap(t.activeWorkers),
    workedBy: normalizeArray(t.workedBy),
    checklist: normalizedChecklist,
    images: normalizeArray(t.images),
    notes: normalizedNotes,
    createdTimestamp: Number(t.createdTimestamp) || 0
  });
}
