import { PlaylistJob, playlistJobState, renderLog } from "./playlist-job-v1.js";
import { downloadAttachment } from "./requests-v1.js";
import { loadServerFilesStatus, setMirrorMode } from "./signal-board-v1.js";
import { esc, renderResult, setBusy, showToast } from "./ui-v1.js";

const historyModeControls = Array.from(
  document.querySelectorAll(
    '[data-action="mirrorMode"][data-resource="history"]',
  ),
);

function renderHistoryCounts(job) {
  if (typeof job.history_scrobbles !== "number") return "";
  const exported = Number(job.history_export_scrobbles || 0).toLocaleString();
  const legacy = Number(
    job.history_legacy_scrobbles_added || 0,
  ).toLocaleString();
  const live = Number(job.live_scrobbles_added || 0).toLocaleString();
  const total = job.history_scrobbles.toLocaleString();
  return `<div class="new-wine-refill">
    <div class="new-wine-choice-title">History summary</div>
    <div class="playlist-dates">Existing export: ${esc(exported)} scrobbles
      · legacy delta: +${esc(legacy)} · live: +${esc(live)} · merged total: ${esc(total)}</div>
  </div>`;
}

function renderHistoryProgress(output, job) {
  setMirrorMode("history", job.history_full_rebuild ? "full" : "incremental");
  const backup = job.history_backup_path
    ? `<div class="playlist-dates">Backup: ${esc(job.history_backup_path)}</div>`
    : "";
  renderResult(
    output,
    `<div class="analysis-state">${esc(playlistJobState(job))}</div>` +
      renderHistoryCounts(job) +
      backup +
      renderLog(job.logs || []),
  );
  const log = output.querySelector(".analysis-log");
  log.scrollTop = log.scrollHeight;
}

function notifyHistoryFinished(job) {
  if (job.status === "completed") {
    showToast("Scrobble history update finished", "ok");
    void loadServerFilesStatus();
  } else if (job.status !== "cancelled" && job.status !== "paused") {
    showToast("Scrobble history update " + job.status, "err");
  }
}

export const scrobbleHistoryJob = new PlaylistJob({
  path: "/commands/update-scrobble-history",
  command: "update_scrobble_history",
  outputId: "scrobbleHistoryProgress",
  startAction: "startScrobbleHistory",
  stopAction: "cancelScrobbleHistory",
  lockedControls: historyModeControls,
  reconnected: "Reconnected to scrobble history update",
  startError: "Could not start scrobble history update",
  pollError: "Could not read scrobble history progress",
  stopError: "Could not stop scrobble history update",
  restoreError: "Could not restore scrobble history progress",
  renderProgress: renderHistoryProgress,
  onTerminal: notifyHistoryFinished,
});

export const scrobbleHistoryActions = {
  startScrobbleHistory() {
    const mode = historyModeControls.find((button) =>
      button.classList.contains("active"),
    );
    return scrobbleHistoryJob.launch(
      new URLSearchParams({
        dry_run: false,
        full_rebuild: mode?.dataset.mirrorMode === "full",
      }),
    );
  },
  cancelScrobbleHistory() {
    return scrobbleHistoryJob.cancel();
  },
  async downloadScrobbleHistory(button) {
    setBusy(button, true, "Downloading…");
    try {
      await downloadAttachment(
        "/scrobble-history/download",
        "lastfmstats-man-et-arms.json",
      );
      showToast("Last.fm history downloaded", "ok");
    } catch (error) {
      showToast(error.detail || "Could not download Last.fm history", "err");
    } finally {
      setBusy(button, false);
    }
  },
};
