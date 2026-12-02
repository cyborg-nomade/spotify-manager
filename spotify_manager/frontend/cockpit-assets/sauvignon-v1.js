import {
  PlaylistJob,
  playlistJobState,
  renderChoiceProgress,
  renderLog,
  trackMatchChoice,
} from "./playlist-job-v1.js";
import { esc, showToast } from "./ui-v1.js";

function renderSauvignonHistory(job) {
  if (!job.week_start) return "";
  return `<div class="playlist-dates">Listening week: ${esc(job.week_start)}
    · ${esc(job.history_scrobbles || 0)} scrobbles across ${esc(job.sauvignon_history_albums || 0)} albums
    · ${esc(job.live_scrobbles_added || 0)} new · ${esc(job.sauvignon_seed_count || 0)} seeds
    · ${esc(job.sauvignon_track_candidate_count || 0)} track candidates
    · ${esc(job.sauvignon_album_candidate_count || 0)} album candidates</div>`;
}

function renderSauvignonSummary(job) {
  if (
    typeof job.playlist_length_before !== "number" ||
    typeof job.playlist_length_after !== "number"
  )
    return "";
  return `<div class="blast-summary">
    <div><strong>${esc(job.added || 0)}</strong><span>${job.dry_run ? "Proposed" : "Added"}</span></div>
    <div><strong>${esc(job.playlist_length_before)}</strong><span>Before</span></div>
    <div><strong>${esc(job.playlist_length_after)}</strong><span>After</span></div>
  </div>`;
}

function renderSauvignonResult(item) {
  const album = item.spotify_album || "No selected Spotify edition";
  const target = [album, item.first_track].filter(Boolean).join(" · ");
  const edition = [item.release_type, item.release_date]
    .filter(Boolean)
    .join(" · ");
  const support = item.supporting_tracks?.length || 0;
  const actionClass = String(item.action || "").replace(/\s+/g, "-");
  return `<div class="blast-selection">
    <div class="blast-selection-title">${esc(item.artist)} · ${esc(item.album)}</div>
    <div class="blast-selection-match">${esc(target)}</div>
    <div class="blast-selection-meta">
      ${edition ? esc(edition) + " · " : ""}base #${esc(item.base_rank)}
      · weekly ${esc(Number(item.weekly_rank || 0).toFixed(3))}
      · score ${esc(Number(item.score || 0).toFixed(3))}
      · best ${esc(Math.round(Number(item.best_match || 0) * 100))}%
      · ${support} ${support === 1 ? "track" : "tracks"}
      · <span class="blast-action ${esc(actionClass)}">${esc(item.action)}</span>
    </div>
  </div>`;
}

function renderSauvignonChoice(choice) {
  if (!choice) return "";
  const options = (choice.options || [])
    .map(
      (option) => `
    <button class="ghost new-wine-option" data-action="sauvignonChoice" data-choice="${esc(option.spotify_id)}">
      <span class="new-wine-option-name">${esc(option.album)}</span>
      <span class="new-wine-option-meta">${esc(option.artist)} · ${esc(option.release_type)}
        · ${esc(option.release_date || "date unknown")} · ${esc(option.total_tracks)} tracks</span>
    </button>`,
    )
    .join("");
  return `<div class="new-wine-choice">
    <div class="new-wine-choice-title">Choose edition · ${esc(choice.artist)} · ${esc(choice.album)}</div>
    <div class="playlist-dates">Only materially different eligible editions are shown.</div>
    <div class="new-wine-options">${options}</div>
    <div class="new-wine-controls">
      <button class="ghost" data-action="sauvignonChoice" data-choice="__skip__">Skip</button>
      <button class="danger" data-action="sauvignonChoice" data-choice="__quit__">Quit</button>
    </div>
  </div>`;
}

function renderSauvignonProgress(output, job) {
  const match = job.track_match_pending_choice;
  const edition = job.sauvignon_pending_choice;
  const prompt = match
    ? trackMatchChoice("sauvignon", job)
    : renderSauvignonChoice(edition);
  const key = match
    ? JSON.stringify([job.job_id, "match", match.request_id])
    : edition
      ? JSON.stringify([job.job_id, "edition", edition])
      : "";
  renderChoiceProgress(
    output,
    `<div class="analysis-state">${esc(playlistJobState(job))}</div>` +
      renderSauvignonHistory(job) +
      renderSauvignonSummary(job) +
      (job.sauvignon_results || []).map(renderSauvignonResult).join("") +
      prompt +
      renderLog(job.logs || []),
    key,
  );
}

function notifySauvignonFinished(job) {
  if (job.status === "completed")
    showToast("Sauvignon discovery finished", "ok");
  else if (job.status === "paused" || job.status === "cancelled")
    showToast(job.detail || "Sauvignon discovery stopped", "ok");
  else showToast("Sauvignon discovery " + job.status, "err");
}

export const sauvignonJob = new PlaylistJob({
  path: "/commands/fill-sauvignon-from-lastfm",
  command: "fill_sauvignon_from_lastfm",
  matchEndpoint: "match",
  outputId: "sauvignonProgress",
  startAction: "startSauvignon",
  stopAction: "cancelSauvignon",
  dryRunId: "sauvignonDryRun",
  lockDryRun: true,
  reconnected: "Reconnected to Sauvignon discovery",
  startError: "Could not start Sauvignon discovery",
  stopError: "Could not stop Sauvignon discovery",
  restoreError: "Could not restore Sauvignon progress",
  renderProgress: renderSauvignonProgress,
  onTerminal: notifySauvignonFinished,
});

export const sauvignonActions = {
  startSauvignon() {
    const dryRun = sauvignonJob.dryRun.checked;
    if (!dryRun && !confirm("Add recommended album markers to Sauvignon?"))
      return;
    return sauvignonJob.launch(new URLSearchParams({ dry_run: dryRun }));
  },
  sauvignonChoice(button) {
    return sauvignonJob.submitChoice(
      button,
      { choice: button.dataset.choice },
      "Could not submit album choice",
    );
  },
  cancelSauvignon() {
    return sauvignonJob.cancel();
  },
};
