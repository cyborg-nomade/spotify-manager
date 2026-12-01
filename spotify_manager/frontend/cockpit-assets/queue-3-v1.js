import {
  PlaylistJob,
  renderChoiceProgress,
  renderLog,
  renderProgressState,
} from "./playlist-job-v1.js";
import { esc, showToast } from "./ui-v1.js";

function renderQueue3Summary(job) {
  if (typeof job.advanced !== "number") return "";
  return `<div class="blast-summary">
    <div><strong>${esc(job.advanced)}</strong><span>Advanced</span></div>
    <div><strong>${esc(job.queue_3_changed_releases || 0)}</strong><span>Releases</span></div>
    <div><strong>${esc(job.completed_artists || 0)}</strong><span>Complete</span></div>
  </div>`;
}

function renderQueue3Transition(item) {
  const next = [
    item.composer_playlist,
    item.target_release !== item.source_release && item.target_release,
    item.target_track,
  ]
    .filter(Boolean)
    .join(" · ");
  let album = "";
  if (item.album_decision) {
    album = " · album " + item.album_decision;
    if (typeof item.album_liked_tracks === "number")
      album += ` ${item.album_liked_tracks}/${item.album_total_tracks}`;
  }
  return `<div class="blast-selection new-kids-result">
    <div class="blast-selection-title">${esc(item.artist)} · ${esc(item.source_track)}</div>
    <div class="blast-selection-match">${esc(item.source_release)}${next ? " → " + esc(next) : ""}</div>
    <div class="blast-selection-meta">
      <span class="blast-action">${esc(item.action)}</span>${esc(album)}
      ${item.reason ? " · " + esc(item.reason) : ""}
    </div>
  </div>`;
}

function renderQueue3AnnualImport(entries) {
  if (!entries.length) return "";
  const rows = entries.map(
    (item) => `<div class="blast-selection new-wine-cellar-result">
    <div class="blast-selection-title">${esc(item.artist)} · ${esc(item.track)}</div>
    <div class="blast-selection-meta">Great Discoveries ${esc(item.source_year)}
      · <span class="blast-action">${esc(item.action)}</span></div>
  </div>`,
  );
  return `<div class="new-wine-refill">
    <div class="new-wine-choice-title">Previous-year import</div>${rows.join("")}
  </div>`;
}

function renderQueue3Release(label, release) {
  return `<div class="blast-selection">
    <div class="blast-selection-title">${label} · ${esc(release?.name || "Unknown")}</div>
    <div class="blast-selection-meta">${esc(release?.release_type)} · ${esc(release?.release_date)}
      · ${esc(release?.total_tracks || 0)} tracks</div>
  </div>`;
}

function renderQueue3Playlists(playlists) {
  const items = playlists.map(
    (playlist) => `<button class="ghost" data-action="queue3Choice"
      data-choice="${esc(playlist.spotify_id)}">
      <span class="new-wine-option-name">${esc(playlist.name)}</span>
      <span class="new-wine-option-meta">${esc(playlist.total_tracks)} tracks · owned</span>
    </button>`,
  );
  return `<div class="new-wine-options">${items.join("")}</div>`;
}

function renderQueue3Choice(choice) {
  if (!choice) return "";
  const release = choice.kind === "release";
  const context = release ? "release boundary" : "composer playlist";
  const options = release
    ? renderQueue3Release("Current", choice.current_release) +
      renderQueue3Release("Next", choice.next_release)
    : renderQueue3Playlists(choice.playlists || []);
  const advance = release
    ? '<button class="primary" data-action="queue3Choice" data-choice="advance">Advance</button>'
    : "";
  return `<div class="new-wine-choice">
    <div class="new-wine-choice-title">${esc(choice.artist)} · ${context}</div>
    ${options}
    <div class="new-wine-controls">${advance}
      <button class="danger" data-action="queue3Choice" data-choice="quit">Quit</button>
    </div>
  </div>`;
}

function renderQueue3Progress(output, job) {
  const choice = job.queue_3_pending_choice;
  const key = choice ? JSON.stringify([job.job_id, choice]) : "";
  renderChoiceProgress(
    output,
    renderProgressState(job, job.queue_3_resumed) +
      renderQueue3Summary(job) +
      (job.queue_3_results || []).map(renderQueue3Transition).join("") +
      renderQueue3AnnualImport(job.queue_3_annual_import || []) +
      renderQueue3Choice(choice) +
      renderLog(job.logs || []),
    key,
  );
}

function notifyQueue3Finished(job) {
  if (job.status === "completed") {
    const message = job.queue_3_annual_only
      ? "Previous-year import finished"
      : "Queue 3 flush finished";
    showToast(message, "ok");
  } else if (job.status === "paused" || job.status === "cancelled") {
    showToast(job.detail || "Queue 3 flush stopped", "ok");
  } else {
    showToast("Queue 3 flush " + job.status, "err");
  }
}

export const queue3Job = new PlaylistJob({
  path: "/commands/flush-queue-3",
  command: "flush_queue_3",
  outputId: "queue3Progress",
  startAction: "startQueue3",
  stopAction: "cancelQueue3",
  dryRunId: "queue3DryRun",
  lockDryRun: true,
  reconnected: "Reconnected to Queue 3 flush",
  startError: "Could not start Queue 3 flush",
  stopError: "Could not stop Queue 3 flush",
  restoreError: "Could not restore Queue 3 progress",
  renderProgress: renderQueue3Progress,
  onTerminal: notifyQueue3Finished,
});

export const queue3Actions = {
  startQueue3() {
    const dryRun = queue3Job.dryRun.checked;
    if (!dryRun && !confirm("Apply the Queue 3 flush to Spotify?")) return;
    return queue3Job.launch(new URLSearchParams({ dry_run: dryRun }));
  },
  queue3Choice(button) {
    return queue3Job.submitChoice(button, { choice: button.dataset.choice });
  },
  cancelQueue3() {
    return queue3Job.cancel();
  },
};
