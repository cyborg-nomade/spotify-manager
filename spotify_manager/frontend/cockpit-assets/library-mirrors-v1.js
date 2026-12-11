import { PlaylistJob, playlistJobState, renderLog } from "./playlist-job-v1.js";
import { api, downloadAttachment, hasPassword } from "./requests-v1.js";
import { loadServerFilesStatus, setMirrorMode } from "./signal-board-v1.js";
import { esc, renderResult, setBusy, showToast } from "./ui-v1.js";

const mirrorJobsPath = "/commands/library-analysis-jobs";
const mirrorLabels = { albums: "Albums", tracks: "Tracks", artists: "Artists" };
let mirrorSessionGeneration = 0;

function renderMirrorMeter(label, item, finished) {
  const { completed, status } = item;
  const total =
    typeof item.total === "number" ? Math.max(item.total, completed) : null;
  const count = total === null ? completed : `${completed} / ${total}`;
  let indicator = '<span class="indeterminate"></span>';
  if (total !== null) {
    const emptyResult = finished || status === "Complete" ? 100 : 0;
    const percent =
      total === 0
        ? emptyResult
        : Math.min(100, Math.round((completed * 100) / total));
    indicator = `<span style="width:${percent}%"></span>`;
  }
  return `<div class="resource-progress" title="${esc(status)}">
    <div class="name">${label}</div><div class="meter">${indicator}</div>
    <div class="count">${esc(count)}</div></div>`;
}

function renderMirrorProgress(output, job) {
  setMirrorMode(job.mirror_resource, job.full_rebuild ? "full" : "incremental");
  const rows = Object.entries(mirrorLabels)
    .map(([name, label]) => {
      const progress = job.resources?.[name];
      return progress
        ? renderMirrorMeter(label, progress, job.status === "completed")
        : "";
    })
    .join("");
  const run = job.run_id ? ` · run ${job.run_id}` : "";
  renderResult(
    output,
    `<div class="analysis-state">${esc(playlistJobState(job) + run)}</div>` +
      rows +
      renderLog(job.logs || []),
  );
  const log = output.querySelector(".analysis-log");
  log.scrollTop = log.scrollHeight;
}

function notifyMirrorFinished(job) {
  if (job.status === "completed") {
    showToast("Analysis finished", "ok");
    void loadServerFilesStatus();
  } else if (job.status !== "cancelled" && job.status !== "paused") {
    showToast(`Analysis ${job.status}`, "err");
  }
}

const libraryMirrorJobs = new Map(
  Object.keys(mirrorLabels).map((resource) => {
    const scope = document.querySelector(
      `[data-mirror-resource="${resource}"]`,
    );
    const controller = new PlaylistJob({
      scope,
      path: `/commands/refresh-library-mirrors/${resource}`,
      jobsPath: mirrorJobsPath,
      outputId: `analysis-mirror-${resource}`,
      startAction: "analysis",
      stopAction: "cancelAnalysis",
      lockedControls: scope.querySelectorAll('[data-action="mirrorMode"]'),
      reconnected: "Reconnected to running analysis",
      startError: "Could not start analysis",
      stopError: "Could not cancel analysis",
      pollError: "Could not read analysis progress",
      renderProgress: renderMirrorProgress,
      onTerminal: notifyMirrorFinished,
    });
    return [resource, controller];
  }),
);

export async function restoreLibraryMirrorJobs() {
  const generation = mirrorSessionGeneration;
  try {
    const jobs = await api(mirrorJobsPath);
    if (generation !== mirrorSessionGeneration || !hasPassword()) return;
    let restored = false;
    for (const job of jobs) {
      if (libraryMirrorJobs.get(job.mirror_resource)?.attach(job))
        restored = true;
    }
    if (restored) showToast("Reconnected to running analysis", "ok");
  } catch (error) {
    if (
      generation === mirrorSessionGeneration &&
      hasPassword() &&
      error.status !== 401
    )
      showToast("Could not restore analysis progress", "err");
  } finally {
    if (generation === mirrorSessionGeneration && hasPassword()) {
      for (const job of libraryMirrorJobs.values()) job.resumeSavedJob();
    }
  }
}

export function resetLibraryMirrorJobs() {
  mirrorSessionGeneration += 1;
  for (const job of libraryMirrorJobs.values()) job.reset();
}

export const libraryMirrorActions = {
  async downloadSpotifyMirrors(button) {
    setBusy(button, true, "Downloading…");
    try {
      await downloadAttachment(
        "/library-mirrors/download",
        "spotify-library-mirrors.zip",
      );
      showToast("Spotify mirrors downloaded", "ok");
    } catch (error) {
      showToast(error.detail || "Could not download Spotify mirrors", "err");
    } finally {
      setBusy(button, false);
    }
  },
  analysis(button) {
    const scope = button.closest("[data-mirror-resource]");
    const mode = scope.querySelector('[data-action="mirrorMode"].active');
    const parameters = new URLSearchParams();
    if (mode?.dataset.mirrorMode === "full")
      parameters.set("full_rebuild", "true");
    return libraryMirrorJobs
      .get(scope.dataset.mirrorResource)
      .launch(parameters);
  },
  cancelAnalysis(button) {
    const scope = button.closest("[data-mirror-resource]");
    return libraryMirrorJobs.get(scope.dataset.mirrorResource).cancel();
  },
};
