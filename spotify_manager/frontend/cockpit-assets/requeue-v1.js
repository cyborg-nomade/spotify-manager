import {
  PlaylistJob,
  playlistJobState,
  renderChoiceProgress,
  renderLog,
} from "./playlist-job-v1.js";
import { esc, showToast } from "./ui-v1.js";

function renderRequeueAlbumChoice(choice, dryRun) {
  if (!choice) return "";
  const request = esc(choice.request_id);
  const albumId = encodeURIComponent(choice.release_id);
  const removal = dryRun
    ? "would be removed in a live run."
    : "will be removed.";
  return `<div class="new-wine-choice">
    <div class="new-wine-choice-title">Next album for ${esc(choice.artist)}</div>
    <div class="blast-selection-match">${esc(choice.release_name)}</div>
    <div class="blast-selection-meta">
      ${esc(choice.release_type)} · ${esc(choice.release_date)} · ${esc(choice.total_tracks)} tracks
      · <a href="https://open.spotify.com/album/${albumId}" target="_blank" rel="noopener noreferrer">Open in Spotify</a>
    </div>
    <div class="blast-selection-meta">Current: ${esc(choice.source_release)} · ${esc(choice.source_track)}</div>
    <div class="blast-selection-meta">Skipping every remaining album completes this artist; the current marker ${removal}</div>
    <div class="new-wine-controls">
      <button class="primary" data-action="requeueAlbumChoice" data-choice="accept" data-request-id="${request}">Accept album</button>
      <button class="ghost" data-action="requeueAlbumChoice" data-choice="skip" data-request-id="${request}">Skip album</button>
      <button class="ghost" data-action="requeueAlbumChoice" data-choice="cancel" data-request-id="${request}">Cancel</button>
    </div>
  </div>`;
}

function renderRequeueTarget(job) {
  if (job.requeue_action === "drop") {
    const removal = job.dry_run ? "would be removed" : "was removed";
    return `<div class="playlist-dates">Final eligible release reached; the current track ${removal}.</div>`;
  }
  if (job.requeue_action !== "advance") return "";
  const metadata = [
    job.requeue_target_release_type,
    job.requeue_target_release_date,
    job.requeue_target_already_present && "track already present",
  ]
    .filter(Boolean)
    .join(" · ");
  return `<div class="blast-selection">
    <div class="blast-selection-title">${esc(job.requeue_target_track || "Unknown first track")}</div>
    <div class="blast-selection-match">Next: ${esc(job.requeue_target_release || "Unknown release")}</div>
    ${metadata ? `<div class="blast-selection-meta">${esc(metadata)}</div>` : ""}
  </div>`;
}

function renderRequeueTransition(job) {
  if (!job.requeue_action) return "";
  return `<div class="new-wine-refill">
    <div class="new-wine-choice-title">${esc(job.requeue_artist || "Playlist head")}</div>
    <div class="blast-selection">
      <div class="blast-selection-title">${esc(job.requeue_source_track || "Unknown track")}</div>
      <div class="blast-selection-match">Current: ${esc(job.requeue_source_release || "Unknown release")}</div>
    </div>
    ${renderRequeueTarget(job)}
  </div>`;
}

function renderRequeueProgress(output, job) {
  const pending = job.requeue_pending_choice;
  const key = pending ? JSON.stringify([job.job_id, pending.request_id]) : "";
  const playlist =
    typeof job.playlist_length_before === "number"
      ? `<div class="playlist-dates">Playlist: ${esc(job.playlist_length_before)} → ${esc(job.playlist_length_after)} tracks</div>`
      : "";
  renderChoiceProgress(
    output,
    `<div class="analysis-state">${esc(playlistJobState(job))}</div>` +
      renderRequeueAlbumChoice(pending, job.dry_run) +
      renderRequeueTransition(job) +
      playlist +
      renderLog(job.logs || []),
    key,
  );
}

function notifyRequeueFinished(job) {
  if (job.status === "completed")
    showToast("Requeue for a Dream finished", "ok");
  else if (job.status === "paused" || job.status === "cancelled")
    showToast(job.detail || "Requeue for a Dream stopped", "ok");
  else showToast("Requeue for a Dream " + job.status, "err");
}

export const requeueJob = new PlaylistJob({
  path: "/commands/flush-requeue-for-a-dream",
  command: "flush_requeue_for_a_dream",
  outputId: "requeueForADreamProgress",
  startAction: "startRequeueForADream",
  stopAction: "cancelRequeueForADream",
  dryRunId: "requeueForADreamDryRun",
  lockDryRun: true,
  reconnected: "Reconnected to Requeue for a Dream",
  startError: "Could not start Requeue for a Dream",
  stopError: "Could not stop Requeue for a Dream",
  restoreError: "Could not restore Requeue for a Dream progress",
  renderProgress: renderRequeueProgress,
  onTerminal: notifyRequeueFinished,
});

export const requeueActions = {
  startRequeueForADream() {
    const dryRun = requeueJob.dryRun.checked;
    if (!dryRun && !confirm("Advance the first Requeue for a Dream artist?"))
      return;
    return requeueJob.launch(new URLSearchParams({ dry_run: dryRun }));
  },
  requeueAlbumChoice(button) {
    return requeueJob.submitChoice(
      button,
      {
        choice: button.dataset.choice,
        request_id: button.dataset.requestId,
      },
      "Could not submit the album choice",
    );
  },
  cancelRequeueForADream() {
    return requeueJob.cancel();
  },
};
