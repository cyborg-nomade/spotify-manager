import {
  PlaylistJob,
  playlistJobState,
  renderChoiceProgress,
  renderLog,
  trackMatchChoice,
} from "./playlist-job-v1.js";
import { esc, showToast } from "./ui-v1.js";

const palaceStartReference = document.getElementById("palaceAlphabeticalStart");
const palaceCursor = document.getElementById("palaceAlphabeticalCursor");

function renderPalaceRefresh(refresh) {
  if (!refresh) return "";
  const backup = refresh.backup_path
    ? `<div class="playlist-dates">Backup: ${esc(refresh.backup_path)}</div>`
    : "";
  return `<div class="new-wine-refill">
    <div class="new-wine-choice-title">Saved albums ${refresh.persisted ? "updated" : "already current"}</div>
    <div class="playlist-dates">${esc(refresh.previous)} → ${esc(refresh.current)}
      · +${esc(refresh.added)} / -${esc(refresh.removed)} · ${esc(refresh.skipped)} skipped</div>
    ${backup}
  </div>`;
}

function renderPalaceCursor(job) {
  if (typeof job.palace_alphabetical_next_index !== "number") return "";
  const next = job.palace_alphabetical_next_index + 1;
  if (job.palace_cursor_only) {
    return `<div class="new-wine-refill">
      <div class="new-wine-choice-title">Next alphabetical album · position ${esc(next)}</div>
      <div class="blast-selection-title">${esc(job.palace_next_album_artist || "Unknown artist")}
        - ${esc(job.palace_next_album || "Unknown album")}</div>
    </div>`;
  }
  const manual = job.palace_alphabetical_cursor_overridden ? " (manual)" : "";
  return `<div class="playlist-dates">Alphabetical cursor${manual}: ${esc(job.palace_alphabetical_start_index + 1)}
    → ${esc(next)}</div>`;
}

function renderPalaceRandomDate(job) {
  if (!job.random_org_timestamp) return "";
  const date = new Date(job.random_org_timestamp);
  const timestamp = Number.isNaN(date.getTime())
    ? job.random_org_timestamp
    : date.toLocaleString();
  const dates = Number(job.palace_available_dates || 0).toLocaleString();
  return `<div class="playlist-dates">Random.org: ${esc(timestamp)}
    · cutoff ${esc(job.palace_cutoff_date)} · ${esc(dates)} eligible dates</div>`;
}

function renderPalaceSelection(result) {
  const position =
    result.history_position && result.albums_on_date
      ? `${result.history_position}/${result.albums_on_date}`
      : "";
  const location =
    result.source === "history"
      ? [result.selected_date, position].filter(Boolean).join(" · ")
      : "saved albums";
  const actionClass = String(result.action || "").replace(/\s+/g, "-");
  return `<div class="blast-selection">
    <div class="blast-selection-title">${esc(result.artist)} - ${esc(result.spotify_album || result.album)}</div>
    <div class="blast-selection-match">${esc(result.first_track || "No Spotify match")}</div>
    <div class="blast-selection-meta">${esc(result.source)} · ${esc(location)}
      · <span class="blast-action ${esc(actionClass)}">${esc(result.action)}</span></div>
  </div>`;
}

function renderPalaceProgress(output, job) {
  const match = job.track_match_pending_choice;
  const key = match ? JSON.stringify([job.job_id, match.request_id]) : "";
  const playlist =
    typeof job.playlist_length_before === "number"
      ? `<div class="playlist-dates">Playlist: ${esc(job.playlist_length_before)} → ${esc(job.playlist_length_after)} tracks</div>`
      : "";
  const retained = renderChoiceProgress(
    output,
    `<div class="analysis-state">${esc(playlistJobState(job))}</div>` +
      renderPalaceRefresh(job.palace_album_refresh) +
      renderPalaceCursor(job) +
      renderPalaceRandomDate(job) +
      (job.palace_results || []).map(renderPalaceSelection).join("") +
      playlist +
      trackMatchChoice("palace", job) +
      renderLog(job.logs || []),
    key,
  );
  if (!retained && job.palace_alphabetical_reference) {
    const field = job.palace_cursor_only ? palaceCursor : palaceStartReference;
    field.value = job.palace_alphabetical_reference;
  }
}

function notifyPalaceFinished(job) {
  if (job.status === "completed") showToast("Palace of Memory finished", "ok");
  else if (job.status === "paused" || job.status === "cancelled")
    showToast(job.detail || "Palace of Memory stopped", "ok");
  else showToast("Palace of Memory " + job.status, "err");
}

export const palaceJob = new PlaylistJob({
  path: "/commands/fill-palace-of-memory",
  command: "fill_palace_of_memory",
  matchEndpoint: "match",
  outputId: "palaceOfMemoryProgress",
  startAction: "startPalaceOfMemory",
  secondaryStartAction: "setPalaceOfMemoryCursor",
  stopAction: "cancelPalaceOfMemory",
  dryRunId: "palaceOfMemoryDryRun",
  lockDryRun: true,
  reconnected: "Reconnected to Palace of Memory",
  startError: "Could not start Palace of Memory",
  stopError: "Could not stop Palace of Memory",
  restoreError: "Could not restore Palace of Memory progress",
  renderProgress: renderPalaceProgress,
  onTerminal: notifyPalaceFinished,
});

export const palaceActions = {
  startPalaceOfMemory() {
    const dryRun = palaceJob.dryRun.checked;
    const reference = palaceStartReference.value.trim();
    if (
      !dryRun &&
      !confirm("Add the selected album first tracks to Palace of Memory?")
    )
      return;
    const parameters = new URLSearchParams({ dry_run: dryRun });
    if (reference) parameters.set("alphabetical_start", reference);
    return palaceJob.launch(parameters);
  },
  setPalaceOfMemoryCursor() {
    const position = Number(palaceCursor.value);
    if (!Number.isInteger(position) || position < 1) {
      showToast("Enter a valid 1-based cursor position", "err");
      palaceCursor.focus();
      return;
    }
    if (!confirm(`Set position ${position} as the next alphabetical album?`))
      return;
    return palaceJob.launch(
      new URLSearchParams({
        dry_run: false,
        set_alphabetical_cursor: position,
      }),
      { label: "Setting…", errorMessage: "Could not set Palace cursor" },
    );
  },
  cancelPalaceOfMemory() {
    return palaceJob.cancel();
  },
};
