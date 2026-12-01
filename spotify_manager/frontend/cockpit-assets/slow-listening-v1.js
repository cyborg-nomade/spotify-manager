import {
  PlaylistJob,
  renderChoiceProgress,
  renderLog,
  renderProgressState,
} from "./playlist-job-v1.js";
import { esc, showToast } from "./ui-v1.js";

function renderSlowListeningSummary(job) {
  if (typeof job.advanced !== "number") return "";
  return `<div class="blast-summary">
    <div><strong>${esc(job.advanced)}</strong><span>Advanced</span></div>
    <div><strong>${esc(job.completed_artists || 0)}</strong><span>Completed</span></div>
    <div><strong>${esc(job.skipped || 0)}</strong><span>Skipped</span></div>
  </div>`;
}

function renderSkippedOptions(label, options) {
  if (!options?.length) return "";
  return `<div class="blast-selection-meta">${label}: ${esc(options.join(", "))}</div>`;
}

function renderSlowListeningResult(item) {
  const actionClass = String(item.action || "").replace(/\s+/g, "-");
  const target = item.target_track
    ? ` → ${esc(item.target_track)} (${esc(item.target_release || "?")})`
    : "";
  return `<div class="blast-selection slow-listening-result ${esc(actionClass)}">
    <div class="blast-selection-title">${esc(item.artist)} · ${esc(item.source_track)}</div>
    <div class="blast-selection-match">${esc(item.source_release)}${target}</div>
    ${renderSkippedOptions("Skipped candidates", item.skipped_candidates)}
    ${renderSkippedOptions("Skipped albums", item.skipped_albums)}
    <div class="blast-selection-meta">
      <span class="blast-action">${esc(item.action)}</span>${item.reason ? " · " + esc(item.reason) : ""}
    </div>
  </div>`;
}

function slowChoiceButton(choice, value, label, style) {
  return `<button class="${style}" data-action="slowListeningChoice"
    data-choice="${value}" data-request-id="${esc(choice.request_id)}">${label}</button>`;
}

function renderSlowAlbumDetails(album) {
  if (!album) return "";
  return `<div class="blast-selection-meta">${esc(album.release_date)} · ${esc(album.total_tracks)} tracks
    · <a href="https://open.spotify.com/album/${encodeURIComponent(album.spotify_id)}"
      target="_blank" rel="noopener noreferrer">Open in Spotify</a>
  </div>`;
}

function renderSlowTrackChoice(choice) {
  const album = choice.kind === "release";
  const title = album
    ? `Next album for ${esc(choice.artist)}`
    : `Next after ${esc(choice.artist)} · ${esc(choice.source_track)}`;
  return `<div class="new-wine-choice">
    <div class="new-wine-choice-title">${title}</div>
    <div class="blast-selection-match">${esc(choice.target_track)} · ${esc(choice.target_release)}</div>
    ${album ? renderSlowAlbumDetails(choice.releases?.[0]) : ""}
    <div class="new-wine-controls">
      ${slowChoiceButton(choice, "advance", album ? "Accept album" : "Add track", "primary")}
      ${slowChoiceButton(choice, "skip", "Skip track", "ghost")}
      ${album ? slowChoiceButton(choice, "skip_album", "Skip album", "ghost") : ""}
      ${slowChoiceButton(choice, "quit", album ? "Pause" : "Quit", "ghost")}
    </div>
  </div>`;
}

function renderSlowRank(release, position, ranks) {
  const options = ranks.map(
    (rank) =>
      `<option value="${rank}"${rank === position ? " selected" : ""}>${rank}</option>`,
  );
  return `<label class="slow-listening-order-row">
    <span><span class="new-wine-option-name">${esc(release.name)}</span>
      <span class="new-wine-option-meta">${esc(release.release_type)} · ${esc(release.release_date)}
        · ${esc(release.total_tracks)} tracks · ${release.saved ? "saved" : "not saved"}
        · ${release.plain ? "plain" : "decorated"}</span></span>
    <select data-slow-order-id="${esc(release.spotify_id)}" aria-label="Order for ${esc(release.name)}">
      ${options.join("")}</select>
  </label>`;
}

function renderSlowReleaseOrder(choice) {
  const releases = choice.releases || [];
  const ranks = releases.map((_, index) => index + 1);
  const rows = releases.map((release, index) =>
    renderSlowRank(release, ranks[index], ranks),
  );
  return `<div class="new-wine-choice">
    <div class="new-wine-choice-title">Order ${esc(choice.artist)} releases dated ${esc(choice.release_date)}</div>
    <div class="slow-listening-order">${rows.join("")}</div>
    <div class="btns"><button class="primary" data-action="submitSlowListeningOrder"
      data-request-id="${esc(choice.request_id)}">Use this order</button></div>
  </div>`;
}

function renderSlowChoice(choice) {
  if (!choice) return "";
  if (choice.kind === "release_order") return renderSlowReleaseOrder(choice);
  if (choice.kind === "completion") {
    return `<div class="new-wine-choice">
      <div class="new-wine-choice-title">${esc(choice.artist)} completed Slow Listening</div>
      <div class="blast-selection-match">Add a replacement artist to the playlist, then continue.</div>
      <div class="btns">${slowChoiceButton(choice, "continue", "Continue", "primary")}</div>
    </div>`;
  }
  return renderSlowTrackChoice(choice);
}

function renderSlowListeningProgress(output, job) {
  const choice = job.slow_listening_pending_choice;
  const key = choice
    ? JSON.stringify([job.job_id, choice.request_id || choice])
    : "";
  renderChoiceProgress(
    output,
    renderProgressState(job, false) +
      renderSlowListeningSummary(job) +
      (job.slow_listening_results || [])
        .map(renderSlowListeningResult)
        .join("") +
      renderSlowChoice(choice) +
      renderLog(job.logs || []),
    key,
  );
}

function notifySlowListeningFinished(job) {
  if (job.status === "completed")
    showToast("Slow Listening flush finished", "ok");
  else if (job.status === "paused" || job.status === "cancelled")
    showToast(job.detail || "Slow Listening flush stopped", "ok");
  else showToast("Slow Listening flush " + job.status, "err");
}

export const slowListeningJob = new PlaylistJob({
  path: "/commands/flush-slow-listening",
  command: "flush_slow_listening",
  outputId: "slowListeningProgress",
  startAction: "startSlowListening",
  stopAction: "cancelSlowListening",
  dryRunId: "slowListeningDryRun",
  lockDryRun: true,
  reconnected: "Reconnected to Slow Listening flush",
  startError: "Could not start Slow Listening flush",
  stopError: "Could not stop Slow Listening flush",
  restoreError: "Could not restore Slow Listening progress",
  renderProgress: renderSlowListeningProgress,
  onTerminal: notifySlowListeningFinished,
});

function submitSlowListeningOrder(button) {
  const prompt = button.closest(".new-wine-choice");
  const ranked = Array.from(
    prompt.querySelectorAll("[data-slow-order-id]"),
    (select) => ({
      id: select.dataset.slowOrderId,
      rank: Number(select.value),
    }),
  );
  if (new Set(ranked.map(({ rank }) => rank)).size !== ranked.length) {
    showToast("Use each release position exactly once", "err");
    return;
  }
  ranked.sort((left, right) => left.rank - right.rank);
  return slowListeningJob.submitChoice(
    button,
    {
      choice: "order",
      request_id: button.dataset.requestId || null,
      order: ranked.map(({ id }) => id),
    },
    "Could not submit release order",
  );
}

export const slowListeningActions = {
  startSlowListening() {
    const dryRun = slowListeningJob.dryRun.checked;
    if (!dryRun && !confirm("Apply the Slow Listening flush to Spotify?"))
      return;
    return slowListeningJob.launch(new URLSearchParams({ dry_run: dryRun }));
  },
  slowListeningChoice(button) {
    return slowListeningJob.submitChoice(
      button,
      {
        choice: button.dataset.choice,
        request_id: button.dataset.requestId || null,
      },
      "Could not submit Slow Listening choice",
    );
  },
  submitSlowListeningOrder,
  cancelSlowListening() {
    return slowListeningJob.cancel();
  },
};
