/********************************************************************
 * AUTHENTICATION, NAVIGATION & UI CONTROLS
 ********************************************************************/
function getCurrentUser() {
  if (!currentUserId) return null;
  const list = normalizeArray(state.users);
  for (let i = 0; i < list.length; i++) {
    if (list[i].id === currentUserId) return list[i];
  }
  return null;
}

function handleLogin() {
  const selectedId = document.getElementById("login-user-select").value;
  const enteredPin = document.getElementById("login-pin").value.trim();
  const list = normalizeArray(state.users);
  let userAccount = null;
  for (let i = 0; i < list.length; i++) {
    if (list[i].id === selectedId) userAccount = list[i];
  }
  const errEl = document.getElementById("login-error");

  if (!userAccount) return;
  const requiredPin = String(userAccount.pin != null ? userAccount.pin : "1234").trim();

  if (enteredPin !== requiredPin) {
    errEl.style.display = "block";
    return;
  }

  errEl.style.display = "none";
  currentUserId = userAccount.id;
  try { localStorage.setItem(SESSION_USER_KEY, currentUserId); } catch (e) {}
  document.getElementById("login-pin").value = "";

  if (!isAdminRole(userAccount)) activeTab = "tasks";
  renderAll();
  try { pollNativePhoneCaptures(false); } catch (e) {}
  try { if (typeof initPushForCurrentUser === "function") initPushForCurrentUser(); } catch (e) {}
}

async function logoutUser() {
  const prevUserId = currentUserId;
  currentUserId = null;
  try { localStorage.removeItem(SESSION_USER_KEY); } catch (e) {}
  closeEditModal();
  closeImageViewer();
  closeLiveCameraModal();
  if (typeof closeConfirmModal === "function") closeConfirmModal();
  renderAll();
  if (prevUserId && typeof removeCurrentDeviceToken === "function") {
    await removeCurrentDeviceToken(prevUserId);
  }
}

function switchTab(tabName) {
  const user = getCurrentUser();
  if (!user || (!isAdminRole(user) && tabName !== "tasks")) return;
  activeTab = tabName;
  renderAll();
}

function toggleDropdownPanel(panelKey, forceState) {
  const nextState = typeof forceState === "boolean" ? forceState : !dropdownState[panelKey];
  dropdownState[panelKey] = nextState;

  const panelEl = document.getElementById("panel-" + panelKey);
  const chevEl = document.getElementById("chev-" + panelKey);
  if (panelEl) {
    panelEl.classList.toggle("hidden", !nextState);
  }
  if (chevEl) {
    chevEl.textContent = nextState ? "Close" : "Open";
  }
  if (panelKey === "taskCreator" && nextState) {
    refreshCalendarIfStale("creator");
    renderScheduleWidget("creator");
  }
  if (panelKey === "triageCreator" && nextState) {
    refreshCalendarIfStale("triage");
    renderScheduleWidget("triage");
  }
  if (panelKey === "recoveryScanner" && nextState) {
    renderRecoverySnapshots();
  }
  if (panelKey === "captureRules" && nextState) {
    populateFilterInputs();
  }
  if (panelKey === "scanLog" && nextState) {
    renderScanLog();
  }
  if (panelKey === "geminiKey" && nextState) {
    const keyInput = document.getElementById("gemini-key-input");
    if (keyInput && state.geminiApiKey) keyInput.value = state.geminiApiKey;
  }
}

function toggleTaskExpanded(taskId) {
  expandedTaskIds[taskId] = !expandedTaskIds[taskId];
  renderAll();
}

function toggleExpandAll(sectionType) {
  const targetTasks = sectionType === "triage"
    ? state.tasks.filter(function(t) { return t.visibility === "triage"; })
    : state.tasks.filter(function(t) { return t.visibility === "assigned" && !t.completed; });

  const anyCollapsed = targetTasks.some(function(t) { return !expandedTaskIds[t.id]; });
  for (let i = 0; i < targetTasks.length; i++) {
    expandedTaskIds[targetTasks[i].id] = anyCollapsed;
  }
  renderAll();
}

function setTaskSortMode(mode) {
  taskSortMode = mode;
  renderAll();
}

function setAdminFilter(userId) {
  adminFilterUserId = userId;
  renderAll();
}

function setTaskSearchQuery(val) {
  taskSearchQuery = String(val || "").trim();
  const clearBtn = document.getElementById("task-search-clear");
  if (clearBtn) {
    clearBtn.classList.toggle("hidden", !taskSearchQuery);
  }
  renderTasksTab();
}

function clearTaskSearch() {
  taskSearchQuery = "";
  const inputEl = document.getElementById("task-search-input");
  if (inputEl) inputEl.value = "";
  const clearBtn = document.getElementById("task-search-clear");
  if (clearBtn) clearBtn.classList.add("hidden");
  renderTasksTab();
}

function toggleUrgentOverdueFilter() {
  urgentOverdueOnly = !urgentOverdueOnly;
  renderAll();
}

/********************************************************************
 * ANDROID BACK BUTTON & KEYBOARD ESCAPE HANDLER
 ********************************************************************/
window.handleAndroidBack = function() {
  const confirmModal = document.getElementById("confirm-modal");
  if (confirmModal && !confirmModal.classList.contains("hidden")) {
    closeConfirmModal();
    return "handled";
  }
  const cameraModal = document.getElementById("camera-capture-modal");
  if (cameraModal && !cameraModal.classList.contains("hidden")) {
    closeLiveCameraModal();
    return "handled";
  }
  const viewerModal = document.getElementById("image-viewer-modal");
  if (viewerModal && !viewerModal.classList.contains("hidden")) {
    closeImageViewer();
    return "handled";
  }
  const editModal = document.getElementById("edit-modal");
  if (editModal && !editModal.classList.contains("hidden")) {
    closeEditModal();
    return "handled";
  }
  if (activeTab !== "tasks" && getCurrentUser()) {
    switchTab("tasks");
    return "handled";
  }
  return "exit";
};

document.addEventListener("keydown", function(e) {
  if (e.key === "Escape") {
    window.handleAndroidBack();
  }
});

/********************************************************************
 * ADMIN USER & API KEY MANAGEMENT
 ********************************************************************/
function saveGeminiKey() {
  if (!isAdminRole(getCurrentUser())) return;
  const keyInput = document.getElementById("gemini-key-input");
  state.geminiApiKey = keyInput.value.trim();
  preferredWorkingModel = null;
  try { localStorage.removeItem(PREFERRED_MODEL_KEY); } catch (e) {}
  keyInput.blur();
  toggleDropdownPanel("geminiKey", false);
  saveGeminiKeyToCloud("AI Settings Updated", "Gemini API key saved and active for photo scanning.", "ADMINS");
}

function addNewUser() {
  if (!isAdminRole(getCurrentUser())) return;
  const nameInput = document.getElementById("new-user-name");
  const roleSelect = document.getElementById("new-user-role");
  const pinInput = document.getElementById("new-user-pin");
  const name = nameInput.value.trim();
  const pin = pinInput.value.trim();
  if (!name) {
    showBanner("Missing Name", "Enter a full name for the new account.");
    return;
  }
  if (!pin || pin.length < 4) {
    showBanner("PIN Required", "Enter a PIN with at least 4 digits.");
    return;
  }

  const selectedRole = (roleSelect.value === "admin" || roleSelect.value === "delegator") ? roleSelect.value : "member";

  state.users.push({
    id: "u_" + Date.now(),
    name: name,
    role: selectedRole,
    pin: pin
  });
  nameInput.value = "";
  pinInput.value = "";
  nameInput.blur();
  toggleDropdownPanel("addUser", false);
  saveUsersToCloud("Account Created", "New " + getRoleDisplayLabel(selectedRole) + " account created for " + name + ".", "ADMINS");
}

function toggleUserPinVisibility(userId) {
  revealedPinUserIds[userId] = !revealedPinUserIds[userId];
  renderTeamTab();
}

function updateUserPin(userId) {
  if (!isAdminRole(getCurrentUser())) return;
  const inputEl = document.getElementById("pin-edit-" + userId);
  if (!inputEl) return;
  const newPin = inputEl.value.trim();
  if (!newPin || newPin.length < 4) {
    showBanner("Invalid PIN", "PIN must be at least 4 digits.");
    return;
  }
  const target = state.users.find(function(u) { return u.id === userId; });
  if (!target) return;
  target.pin = newPin;
  inputEl.value = "";
  inputEl.blur();
  saveUsersToCloud("PIN Updated", "Updated login PIN for " + target.name + ".", "ADMINS");
}

function updateUserRole(userId, newRole) {
  const actor = getCurrentUser();
  if (!isAdminRole(actor) || userId === actor.id) return;
  if (newRole !== "admin" && newRole !== "delegator" && newRole !== "member") return;

  const target = state.users.find(function(u) { return u.id === userId; });
  if (!target || target.role === newRole) return;

  target.role = newRole;
  if (document.activeElement && typeof document.activeElement.blur === "function") {
    document.activeElement.blur();
  }
  saveUsersToCloud(
    "Role Updated",
    target.name + " is now assigned the " + getRoleDisplayLabel(newRole) + " role.",
    "ADMINS"
  );
}

function removeUser(userId) {
  const actor = getCurrentUser();
  if (!isAdminRole(actor) || userId === actor.id) return;
  if (state.users.length <= 1) return;

  const target = state.users.find(function(u) { return u.id === userId; });
  if (!target) return;

  openConfirmModal(
    "Remove User Account?",
    "Remove \"" + target.name + "\" (" + getRoleDisplayLabel(target.role) + ")? They will no longer be able to sign in.",
    "Remove Account",
    function() {
      if (state.users.length <= 1) return;
      state.users = state.users.filter(function(u) { return u.id !== userId; });
      if (adminFilterUserId === userId) {
        adminFilterUserId = "ALL";
      }
      saveUsersToCloud("Account Removed", "Removed user account for " + target.name + ".", "ADMINS");
    }
  );
}

/********************************************************************
 * DISPLAY BADGE & LOOKUP HELPERS
 ********************************************************************/
function getSourceBadge(source) {
  const map = {
    SMS: { cls: "src-sms", label: "Text Message" },
    SAMSUNG: { cls: "src-samsung", label: "Reminder" },
    CAL: { cls: "src-cal", label: "Calendar" },
    MANUAL: { cls: "src-manual", label: "Direct Task" }
  };
  const item = map[source] || map.MANUAL;
  return '<span class="badge ' + item.cls + '">' + item.label + '</span>';
}

function getUrgentBadge(isUrgent) {
  if (!isUrgent) return "";
  return '<span class="badge badge-urgent">URGENT</span>';
}

function getDuePillHtml(task) {
  const label = formatFriendlyDueLabel(task.dueDate, task.duePeriod, task.due || "Today");
  const todayIso = getTodayIso();
  let cls = "due-pill";
  if (!task.completed && task.dueDate && task.dueDate < todayIso) {
    cls += " due-overdue";
  } else if (task.duePeriod === "PM") {
    cls += " due-pm";
  } else {
    cls += " due-am";
  }
  return '<span class="' + cls + '">Due: ' + escapeHtmlAttr(label) + '</span>';
}

function getUserName(userId) {
  const list = normalizeArray(state.users);
  for (let i = 0; i < list.length; i++) {
    if (list[i].id === userId) return list[i].name;
  }
  return "Unassigned";
}

function getAssigneeBadges(assignedToField, highlightedWorkerIds, isCompleted) {
  const assignedIds = normalizeArray(assignedToField);
  const highlightedIds = normalizeArray(highlightedWorkerIds);
  const displayIds = assignedIds.slice();

  for (let i = 0; i < highlightedIds.length; i++) {
    if (displayIds.indexOf(highlightedIds[i]) === -1) {
      displayIds.push(highlightedIds[i]);
    }
  }

  if (displayIds.length === 0) return '<span class="assignee-pill">Unassigned</span>';

  return displayIds.map(function(id) {
    const isHighlighted = highlightedIds.indexOf(id) !== -1;
    const cls = isHighlighted
      ? (isCompleted ? "assignee-pill worker-active worker-completed" : "assignee-pill worker-active")
      : "assignee-pill";
    return '<span class="' + cls + '">' + escapeHtmlAttr(getUserName(id)) + '</span>';
  }).join(" ");
}
