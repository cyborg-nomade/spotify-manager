import {
  PlaylistJob,
  renderChoiceProgress,
  renderLog,
  renderProgressState,
} from "./playlist-job-v1.js";
import { esc, showToast } from "./ui-v1.js";

const queueFillCommand = "fill_queue_from_lastfm";
const queueModeButtons = Array.from(
  document.querySelectorAll('[data-action="queueFillMode"]'),
);
const queueCountInput = document.getElementById("queueCount");
const queueMaximumInput = document.getElementById("queueMaximum");
const queueCountControl = document.getElementById("queueCountControl");
const queueMaximumControl = document.getElementById("queueMaximumControl");

function setQueueMode(mode) {
  for (const button of queueModeButtons) {
    const selected = button.dataset.queueMode === mode;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", String(selected));
  }
  queueCountControl.hidden = mode !== "count";
  queueMaximumControl.hidden = mode !== "maximum";
}

function restoreQueueFillTarget(job) {
  const maximum = typeof job.queue_max_playlist_length === "number";
  setQueueMode(maximum ? "maximum" : "count");
  if (maximum) queueMaximumInput.value = job.queue_max_playlist_length;
  else if (typeof job.requested_count === "number")
    queueCountInput.value = job.requested_count;
}

function renderQueueSummary(job, filling) {
  if (typeof job.playlist_length_before !== "number") return "";
  const firstValue = filling ? job.added : job.processed;
  const firstLabel = filling ? "Selected" : "Processed";
  return `<div class="blast-summary">
    <div><strong>${esc(firstValue || 0)}</strong><span>${firstLabel}</span></div>
    <div><strong>${esc(job.playlist_length_before)}</strong><span>Before</span></div>
    <div><strong>${esc(job.playlist_length_after)}</strong><span>After</span></div>
  </div>`;
}

function renderQueueHistory(job) {
  if (!job.week_start) return "";
  return `<div class="playlist-dates">Listening week: ${esc(job.week_start)} ·
    ${esc(job.history_scrobbles || 0)} scrobbles across ${esc(job.queue_history_artists || 0)} artists ·
    ${esc(job.queue_seed_count || 0)} seeds · ${esc(job.candidate_count || 0)} candidates
  </div>`;
}

function renderQueueFillResult(item) {
  const target = [item.spotify_artist || "No Spotify mapping", item.track]
    .filter(Boolean)
    .join(" · ");
  const support = (item.supporting_seeds || []).length;
  return `<div class="blast-selection">
    <div class="blast-selection-title">${esc(item.lastfm_artist)}</div>
    <div class="blast-selection-match">${esc(target)}</div>
    <div class="blast-selection-meta">score ${esc(Number(item.score || 0).toFixed(3))}
      · best ${esc(Math.round(Number(item.best_match || 0) * 100))}% ·
      ${esc(support)} ${support === 1 ? "seed" : "seeds"}${item.followed ? " · follow" : ""} ·
      <span class="blast-action">${esc(item.action)}</span>
    </div>
  </div>`;
}

function renderQueueFlushResult(item) {
  const target = [item.target_release, item.target_track || "No replacement"]
    .filter(Boolean)
    .join(" · ");
  return `<div class="blast-selection">
    <div class="blast-selection-title">${esc(item.artist)} · ${esc(item.source_track)}</div>
    <div class="blast-selection-match">${esc(target)}</div>
    <div class="blast-selection-meta">top ${esc(item.top_liked_tracks)}/${esc(item.top_tracks)}
      · total ${esc(item.total_liked_tracks)}${item.reason ? " · " + esc(item.reason) : ""} ·
      <span class="blast-action">${esc(item.action)}</span>
    </div>
  </div>`;
}

function renderQueueArtist(candidate) {
  const popularity =
    typeof candidate.popularity === "number"
      ? ` · pop ${candidate.popularity}`
      : "";
  return `<button class="ghost new-wine-option" data-action="queueArtistChoice"
    data-choice="${esc(candidate.spotify_id)}"><strong>${esc(candidate.name)}</strong>
    <span>${candidate.exact_name ? "exact" : "possible"}${esc(popularity)}</span>
  </button>`;
}

function renderQueueChoice(choice) {
  if (!choice) return "";
  const score = Number(choice.score || 0).toFixed(3);
  return `<div class="new-wine-choice">
    <div class="new-wine-choice-title">Map ${esc(choice.artist)}</div>
    <div class="playlist-dates">base #${esc(choice.base_rank)} · score ${esc(score)} ·
      ${esc((choice.supporting_seeds || []).length)} seeds</div>
    <div class="new-wine-options">${(choice.candidates || []).map(renderQueueArtist).join("")}</div>
    <div class="analysis-actions queue-search-controls">
      <input id="queueArtistSearch" type="text" aria-label="Spotify artist search" placeholder="New Spotify artist search" />
      <button class="ghost" data-action="queueArtistSearch">Search</button>
    </div>
    <div class="new-wine-controls">
      <button class="ghost" data-action="queueArtistChoice" data-choice="skip">Skip</button>
      <button class="danger" data-action="queueArtistChoice" data-choice="quit">Quit</button>
    </div>
  </div>`;
}

function renderQueueProgress(output, job) {
  const filling = job.command === queueFillCommand;
  if (filling) restoreQueueFillTarget(job);
  const history = filling ? renderQueueHistory(job) : "";
  const results = filling
    ? (job.queue_fill_results || []).map(renderQueueFillResult)
    : (job.queue_flush_results || []).map(renderQueueFlushResult);
  const choice = job.queue_pending_choice;
  const key = choice ? JSON.stringify([job.job_id, choice]) : "";
  renderChoiceProgress(
    output,
    renderProgressState(job, job.queue_resumed) +
      history +
      renderQueueSummary(job, filling) +
      results.join("") +
      renderQueueChoice(choice) +
      renderLog(job.logs || []),
    key,
  );
}

function notifyQueueFinished(job) {
  if (job.status === "completed") {
    showToast(
      job.command === "flush_queue"
        ? "Queue flush finished"
        : "Queue fill finished",
      "ok",
    );
  } else if (job.status === "paused" || job.status === "cancelled") {
    showToast(job.detail || "Queue routine stopped", "ok");
  } else {
    showToast(`Queue routine ${job.status}`, "err");
  }
}

export const queueJob = new PlaylistJob({
  path: "/commands/fill-queue-from-lastfm",
  command: queueFillCommand,
  commandPaths: { flush_queue: "/commands/flush-queue" },
  outputId: "queueProgress",
  startAction: "startQueueFill",
  secondaryStartAction: "startQueueFlush",
  stopAction: "cancelQueue",
  dryRunId: "queueDryRun",
  lockDryRun: true,
  lockedControls: [...queueModeButtons, queueCountInput, queueMaximumInput],
  reconnected: "Reconnected to Queue routine",
  startError: "Could not start Queue fill",
  pollError: "Could not read Queue progress",
  stopError: "Could not stop Queue routine",
  restoreError: "Could not restore Queue progress",
  renderProgress: renderQueueProgress,
  onTerminal: notifyQueueFinished,
});

export const queueActions = {
  queueFillMode(button) {
    setQueueMode(button.dataset.queueMode);
  },
  startQueueFill() {
    const maximum =
      queueModeButtons.find((button) => button.classList.contains("active"))
        ?.dataset.queueMode === "maximum";
    const input = maximum ? queueMaximumInput : queueCountInput;
    const value = Number(input.value);
    if (!Number.isInteger(value) || value < 1) {
      showToast("Enter a positive whole number", "err");
      input.focus();
      return;
    }
    const dryRun = queueJob.dryRun.checked;
    if (
      !dryRun &&
      !confirm("Follow artists and add their tracks to The Queue?")
    )
      return;
    const target = maximum ? "max_playlist_length" : "count";
    return queueJob.launch(
      new URLSearchParams({ [target]: value, dry_run: dryRun }),
      {
        reconnected: "Reconnected to Queue fill",
      },
    );
  },
  startQueueFlush() {
    const dryRun = queueJob.dryRun.checked;
    if (!dryRun && !confirm("Advance the first 10 artists in The Queue?"))
      return;
    return queueJob.launch(new URLSearchParams({ dry_run: dryRun }), {
      command: "flush_queue",
      errorMessage: "Could not start Queue flush",
      reconnected: "Reconnected to Queue flush",
    });
  },
  queueArtistChoice(button) {
    return queueJob.submitChoice(
      button,
      { choice: button.dataset.choice },
      "Could not submit Spotify artist mapping",
    );
  },
  queueArtistSearch(button) {
    const input = document.getElementById("queueArtistSearch");
    const search = input?.value.trim();
    if (!search) {
      showToast("Enter a Spotify artist search", "err");
      input?.focus();
      return;
    }
    return queueJob.submitChoice(
      button,
      { choice: `search:${search}` },
      "Could not search for Spotify artist",
    );
  },
  cancelQueue() {
    return queueJob.cancel();
  },
};
