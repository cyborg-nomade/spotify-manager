import { queue2Job } from "./album-discovery-v1.js";
import { foundArtJob } from "./discovery-v1.js";
import { setWineFlushMode } from "./new-wine-v1.js";
import { queueJob } from "./queue-v1.js";
import { queue3Job } from "./queue-3-v1.js";
import { api, hasPassword } from "./requests-v1.js";
import { sauvignonJob } from "./sauvignon-v1.js";
import { isAnalysisActive, setBusy, showToast } from "./ui-v1.js";

const flushRefreshDelay = 5000;
const flushReadTimeout = 15000;
const flushState = document.getElementById("flushModeState");
const flushCounts = document.getElementById("flushModeCounts");
const flushReason = document.getElementById("flushModeReason");
const flushError = document.getElementById("flushModeError");
const flushControlButtons = document.querySelectorAll(
  '[data-action="flushModeControl"]',
);
const flushCheckButton = document.querySelector(
  '[data-action="checkFlushMode"]',
);
const flushRestrictedStarts = [
  [foundArtJob.start, foundArtJob],
  [sauvignonJob.start, sauvignonJob],
  [queueJob.start, queueJob],
  [document.querySelector('[data-action="startQueueFlush"]'), queueJob],
  [queue2Job.start, queue2Job],
  [queue3Job.start, queue3Job],
  ...Array.from(
    document.querySelectorAll('[data-action="openGenreReveal"]'),
    (button) => [button, null],
  ),
];
let flushModeSession = null;

function isCurrentFlushSession(session) {
  return session && session === flushModeSession && hasPassword();
}

function applyFlushRestrictions(status) {
  const blocked = !status || status.active;
  for (const [button, job] of flushRestrictedStarts) {
    const busy = button.dataset.busy === "true";
    button.dataset.flushBlocked = String(blocked);
    button.disabled = blocked || busy || isAnalysisActive(job?.status);
    if (!busy)
      button.title = blocked
        ? "Flush Mode blocks new starts of this routine."
        : "";
  }
  setWineFlushMode(status);
}

function showFlushChecking() {
  flushState.textContent = "Checking…";
  flushError.textContent = "";
  applyFlushRestrictions(null);
}

function showFlushUnavailable() {
  flushState.textContent = "Unavailable";
  flushError.textContent =
    "Flush Mode could not be read. New starts are blocked until it is available.";
  applyFlushRestrictions(null);
}

function renderFlushMode(status) {
  flushState.textContent = status.active ? "Active" : "Normal";
  flushReason.textContent = status.reason;
  const checkedAt = status.checked_at
    ? new Date(status.checked_at).toLocaleString()
    : "never";
  flushCounts.textContent = `The Queue: ${status.queue_tracks ?? "unknown"} · Queue 2: ${status.queue_2_tracks ?? "unknown"} · Last successful check: ${checkedAt}`;
  flushError.textContent = status.error
    ? `Last check failed. ${status.error}`
    : "";
  for (const button of flushControlButtons) {
    const selected = button.dataset.control === status.control;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", String(selected));
  }
  applyFlushRestrictions(status);
}

function stopFlushRead(session) {
  if (!session) return;
  clearTimeout(session.timer);
  const read = session.read;
  session.read = null;
  read?.abort();
}

function canRefreshFlushMode(session) {
  return (
    isCurrentFlushSession(session) &&
    !session.operation &&
    document.visibilityState !== "hidden" &&
    navigator.onLine
  );
}

function scheduleFlushRefresh(session) {
  clearTimeout(session.timer);
  if (canRefreshFlushMode(session))
    session.timer = setTimeout(
      () => refreshFlushMode(session),
      flushRefreshDelay,
    );
}

async function refreshFlushMode(session) {
  if (!canRefreshFlushMode(session) || session.read) return;
  const read = new AbortController();
  session.read = read;
  const timeout = setTimeout(() => read.abort(), flushReadTimeout);
  try {
    const status = await api("/flush-mode", { signal: read.signal });
    if (!isCurrentFlushSession(session) || session.read !== read) return;
    if (read.signal.aborted || !status) showFlushUnavailable();
    else renderFlushMode(status);
  } catch {
    if (isCurrentFlushSession(session) && session.read === read)
      showFlushUnavailable();
  } finally {
    clearTimeout(timeout);
    if (session.read === read) {
      session.read = null;
      scheduleFlushRefresh(session);
    }
  }
}

function syncFlushModeOnReturn() {
  const session = flushModeSession;
  if (!isCurrentFlushSession(session)) return;
  if (document.visibilityState === "hidden" || !navigator.onLine) {
    stopFlushRead(session);
    if (document.visibilityState !== "hidden") showFlushUnavailable();
    return;
  }
  if (session.operation || session.read) return;
  clearTimeout(session.timer);
  showFlushChecking();
  void refreshFlushMode(session);
}

function lockFlushControls(disabled) {
  for (const button of flushControlButtons) button.disabled = disabled;
  flushCheckButton.disabled = disabled;
}

async function updateFlushMode(path, options, failure) {
  const session = flushModeSession;
  if (!isCurrentFlushSession(session) || session.operation) return;
  stopFlushRead(session);
  session.operation = true;
  lockFlushControls(true);
  showFlushChecking();
  const checking = options.method === "POST";
  if (checking) setBusy(flushCheckButton, true, "Checking queue counts…");
  let saved = false;
  try {
    const status = await api(path, options);
    if (!isCurrentFlushSession(session)) return;
    if (navigator.onLine) renderFlushMode(status);
    else showFlushUnavailable();
    saved = true;
  } catch (error) {
    if (!isCurrentFlushSession(session)) return;
    showFlushUnavailable();
    showToast(error.detail || failure, "err");
  } finally {
    if (isCurrentFlushSession(session)) {
      session.operation = false;
      if (checking) setBusy(flushCheckButton, false);
      lockFlushControls(false);
      if (saved) scheduleFlushRefresh(session);
      else void refreshFlushMode(session);
    }
  }
}

export function resetFlushMode() {
  stopFlushRead(flushModeSession);
  flushModeSession = null;
  if (flushCheckButton.dataset.busy === "true")
    setBusy(flushCheckButton, false);
  lockFlushControls(false);
  for (const button of flushControlButtons) {
    button.classList.remove("active");
    button.setAttribute("aria-pressed", "false");
  }
  flushCounts.textContent = "Queue counts have not been checked.";
  flushReason.textContent = "";
  showFlushChecking();
}

export function startFlushMode() {
  flushModeSession = {};
  applyFlushRestrictions(null);
  syncFlushModeOnReturn();
}

export const flushModeActions = {
  flushModeControl(button) {
    return updateFlushMode(
      "/flush-mode/control",
      { method: "PUT", json: { control: button.dataset.control } },
      "Could not save Flush Mode",
    );
  },
  checkFlushMode() {
    return updateFlushMode(
      "/flush-mode/check",
      { method: "POST" },
      "Could not check Flush Mode",
    );
  },
};

document.addEventListener("visibilitychange", syncFlushModeOnReturn);
window.addEventListener("online", syncFlushModeOnReturn);
window.addEventListener("offline", syncFlushModeOnReturn);
window.addEventListener("pagehide", () => stopFlushRead(flushModeSession));
window.addEventListener("pageshow", (event) => {
  if (event.persisted) syncFlushModeOnReturn();
});
