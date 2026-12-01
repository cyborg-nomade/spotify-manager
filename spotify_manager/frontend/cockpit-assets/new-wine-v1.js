import {
  PlaylistJob,
  renderChoiceProgress,
  renderLog,
  renderProgressState,
} from "./playlist-job-v1.js";
import { esc, isAnalysisActive, showToast } from "./ui-v1.js";

const noDiscovery = document.getElementById("newWineNoDiscovery");
const albumEndpoints = document.getElementById("newWineChooseEndpoints");
const dropLabels = new Map([
  ["three_consecutive_unliked", "3 unliked"],
  ["manual_selection", "chosen"],
  ["only_current_year_single", "only current-year single"],
]);

let flushMode = null;
let noDiscoveryForced = false;
let noDiscoveryPreference = false;

function updateWineControls() {
  const active = isAnalysisActive(newWineJob.status);
  const start = newWineJob.start;
  start.dataset.flushBlocked = String(!flushMode);
  start.disabled = !flushMode || start.dataset.busy === "true" || active;
  albumEndpoints.disabled = active;
  noDiscovery.disabled = active || !flushMode || flushMode.active;
  if (active || !flushMode) return;
  if (flushMode.active) {
    if (!noDiscoveryForced) noDiscoveryPreference = noDiscovery.checked;
    noDiscoveryForced = true;
    noDiscovery.checked = true;
  } else if (noDiscoveryForced) {
    noDiscoveryForced = false;
    noDiscovery.checked = noDiscoveryPreference;
  }
}

export function setWineFlushMode(status) {
  flushMode = status;
  updateWineControls();
}

function renderWineSummary(job) {
  if (typeof job.advanced !== "number") return "";
  return `<div class="blast-summary">
    <div><strong>${esc(job.advanced)}</strong><span>Advanced</span></div>
    <div><strong>${esc(job.dropped || 0)}</strong><span>Dropped</span></div>
    <div><strong>${esc(job.sent_to_sauvignon || 0)}</strong><span>Sauvignon</span></div>
  </div>`;
}

function wineLibraryCounts(item) {
  const counts = [];
  if (typeof item.liked_tracks === "number")
    counts.push(`${item.liked_tracks} liked tracks`);
  if (typeof item.saved_albums === "number")
    counts.push(`${item.saved_albums} saved albums`);
  return counts.join(" · ");
}

function renderWineRefill(cellar) {
  if (!cellar) return "";
  const fallback = cellar.discovery_fallback
    ? '<div class="playlist-dates">No Discovery turned off: recovery could not fill all 10 tracks.</div>'
    : "";
  const rows = (cellar.results || []).map((item) => {
    const counts = wineLibraryCounts(item);
    return `<div class="blast-selection new-wine-cellar-result">
      <div class="blast-selection-title">${esc(item.artist)} · ${esc(item.source_track)}</div>
      <div class="blast-selection-meta"><span class="blast-action added">${esc(item.action)}</span>
        ${counts ? " · " + esc(counts) : ""}</div>
    </div>`;
  });
  return `<div class="new-wine-refill">
    <div class="new-wine-choice-title">Wine Cellar refill · ${cellar.no_discovery ? "no discovery" : "all artists"}</div>
    ${fallback}<div class="blast-summary">
      <div><strong>${esc(cellar.before)} → ${esc(cellar.after)}</strong><span>New Wine</span></div>
      <div><strong>${esc(cellar.added)}</strong><span>Added</span></div>
      <div><strong>${esc(cellar.ineligible)}</strong><span>${cellar.discovery_fallback ? "Recovery exclusions" : "Ineligible"}</span></div>
    </div><div class="playlist-dates">${esc(cellar.removed_from_cellar)} removed from Wine Cellar</div>
    ${rows.join("")}
  </div>`;
}

function renderWineResult(item) {
  const actionClass = String(item.action || "").replace(/\s+/g, "-");
  let action = item.action || "";
  if (item.advance_reason === "next_liked_track") action += " · next liked";
  if (item.drop_reason)
    action += " · " + (dropLabels.get(item.drop_reason) || item.drop_reason);
  if (item.album_unsaved) action += " · unsaved";
  if (item.canonical_cutoff_track)
    action += " · canonical end at " + item.canonical_cutoff_track;
  const next = item.continuation_track
    ? `${item.continuation_release} · ${item.continuation_track}`
    : item.target_track;
  return `<div class="blast-selection new-wine-result ${esc(actionClass)}">
    <div class="blast-selection-title">${esc(item.artist)} · ${esc(item.source_track)}</div>
    <div class="blast-selection-match">${esc(item.release)} · ${esc(item.release_type)}${next ? " → " + esc(next) : ""}</div>
    <div class="blast-selection-meta">${item.current_liked ? "liked" : "unliked"} · streak ${esc(item.consecutive_unliked)}
      · <span class="blast-action">${esc(action)}</span></div>
  </div>`;
}

function wineChoiceButton(choice, label, style, requestId) {
  return `<button class="${style}" data-action="newWineChoice" data-choice="${esc(choice)}" data-request-id="${esc(requestId)}">${label}</button>`;
}

function wineChoiceControls(choice, buttons, className = "new-wine-controls") {
  const actions = buttons.map(([value, label, style]) =>
    wineChoiceButton(value, label, style, choice.request_id),
  );
  return `<div class="${className}">${actions.join("")}</div>`;
}

function renderWineCellarChoice(choice) {
  const id = encodeURIComponent(choice.release_id ?? "");
  const buttons = [
    ["accept", "Accept transfer", "primary"],
    ["skip", "Skip this run", "ghost"],
    ["quit", "Quit", "ghost"],
  ];
  return `<div class="new-wine-choice">
    <div class="new-wine-choice-title">Wine Cellar → New Wine</div>
    <div class="blast-selection-match">${esc(choice.artist)} · ${esc(choice.release)} · ${esc(choice.source_track)}</div>
    <div class="blast-selection-meta">${esc(wineLibraryCounts(choice))}</div>
    <a href="https://open.spotify.com/album/${id}" target="_blank" rel="noopener">Open album in Spotify</a>
    ${wineChoiceControls(choice, buttons)}
  </div>`;
}

function renderWineEndpointChoice(choice) {
  const buttons = [
    ["cutoff", "Yes, finish", "danger"],
    ["continue", "No, continue", "ghost"],
    ["skip", "Skip", "ghost"],
    ["quit", "Quit", "ghost"],
  ];
  return `<div class="new-wine-choice">
    <div class="new-wine-choice-title">Last canonical track?</div>
    <div class="blast-selection-match">${esc(choice.artist)} · ${esc(choice.release)} · ${esc(choice.source_track)}</div>
    <div class="blast-selection-meta">Track ${esc(choice.track_position)} / ${esc(choice.total_tracks)}</div>
    ${wineChoiceControls(choice, buttons, "new-wine-controls endpoint-controls")}
  </div>`;
}

function renderWineReleaseChoice(choice) {
  const releases = (choice.releases || []).map((release) => {
    const label = `<span class="new-wine-option-name">${esc(release.name)}</span>
      <span class="new-wine-option-meta">${esc(release.release_type)} · ${esc(release.release_date)}
        · ${esc(release.total_tracks)} tracks · ${esc(release.primary_artist_name)}</span>`;
    return wineChoiceButton(
      release.spotify_id,
      label,
      "ghost",
      choice.request_id,
    );
  });
  const buttons = [
    choice.terminal_release
      ? ["finish", "Finish", "danger"]
      : ["drop", "Drop", "danger"],
    ["skip", "Skip", "ghost"],
    ["quit", "Quit", "ghost"],
  ];
  return `<div class="new-wine-choice">
    <div class="new-wine-choice-title">${esc(choice.artist)} · ${esc(choice.source_track)}</div>
    <div class="new-wine-options">${releases.join("")}</div>
    ${wineChoiceControls(choice, buttons)}
  </div>`;
}

function renderWineChoice(choice) {
  if (!choice) return "";
  if (choice.kind === "cellar_transfer") return renderWineCellarChoice(choice);
  if (choice.kind === "album_endpoint") return renderWineEndpointChoice(choice);
  return renderWineReleaseChoice(choice);
}

function renderWineProgress(output, job) {
  noDiscovery.checked = Boolean(job.no_discovery);
  albumEndpoints.checked = Boolean(job.choose_album_endpoints);
  updateWineControls();
  const modes = [
    job.no_discovery && "No discovery",
    job.choose_album_endpoints && "Album endpoints",
  ];
  const choice = job.pending_choice;
  const key =
    choice && job.status === "waiting"
      ? JSON.stringify([job.job_id, choice])
      : "";
  renderChoiceProgress(
    output,
    renderProgressState(job, false, modes) +
      renderWineSummary(job) +
      (job.new_wine_results || []).map(renderWineResult).join("") +
      renderWineRefill(job.new_wine_refill) +
      renderWineChoice(choice) +
      renderLog(job.logs || []),
    key,
  );
}

function notifyWineFinished(job) {
  if (job.status === "completed") showToast("New Wine flush finished", "ok");
  else if (job.status === "paused" || job.status === "cancelled")
    showToast(job.detail || "New Wine flush stopped", "ok");
  else showToast("New Wine flush " + job.status, "err");
}

export const newWineJob = new PlaylistJob({
  path: "/commands/flush-new-wine",
  command: "flush_new_wine",
  outputId: "newWineProgress",
  startAction: "startNewWine",
  stopAction: "cancelNewWine",
  dryRunId: "newWineDryRun",
  lockDryRun: true,
  reconnected: "Reconnected to New Wine flush",
  startError: "Could not start New Wine flush",
  stopError: "Could not stop New Wine flush",
  restoreError: "Could not restore New Wine progress",
  renderProgress: renderWineProgress,
  onTerminal: notifyWineFinished,
});

export function resetNewWine() {
  newWineJob.reset();
  setWineFlushMode(null);
}

export const newWineActions = {
  startNewWine() {
    const dryRun = newWineJob.dryRun.checked;
    if (!dryRun && !confirm("Apply the New Wine flush to Spotify?")) return;
    return newWineJob.launch(
      new URLSearchParams({
        dry_run: dryRun,
        no_discovery: noDiscovery.checked,
        choose_album_endpoints: albumEndpoints.checked,
      }),
    );
  },
  newWineChoice(button) {
    return newWineJob.submitChoice(button, {
      choice: button.dataset.choice,
      request_id: button.dataset.requestId || null,
    });
  },
  cancelNewWine() {
    return newWineJob.cancel();
  },
};
