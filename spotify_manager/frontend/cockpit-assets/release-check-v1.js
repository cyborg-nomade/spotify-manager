import {
  PlaylistJob,
  playlistJobState,
  renderChoiceProgress,
  renderLog,
} from "./playlist-job-v1.js";
import { api, hasPassword } from "./requests-v1.js";
import { esc, showToast } from "./ui-v1.js";

const releaseStateKey = "spotify-manager-release-check-state-v1";
const releaseStatePath = "/commands/check-new-releases-state";
let releaseStateSession = {
  fingerprint: null,
  sync: null,
  reconciliation: null,
};

function currentReleaseSession(session) {
  return session === releaseStateSession && hasPassword();
}

function cachedReleaseCheckState() {
  try {
    const snapshot = JSON.parse(
      localStorage.getItem(releaseStateKey) || "null",
    );
    return snapshot?.state && snapshot.fingerprint ? snapshot : null;
  } catch {
    return null;
  }
}

function rememberReleaseCheckState(session, snapshot) {
  if (!currentReleaseSession(session)) return;
  session.fingerprint = snapshot.fingerprint;
  if (!snapshot.state) return;
  try {
    localStorage.setItem(releaseStateKey, JSON.stringify(snapshot));
  } catch {
    showToast("Release state backup could not be saved in this browser", "err");
  }
}

function releaseStateTime(snapshot) {
  const timestamp = new Date(snapshot?.updated_at ?? "").getTime();
  return Number.isNaN(timestamp) ? 0 : timestamp;
}

async function reconcileReleaseState(session) {
  const server = await api(releaseStatePath);
  if (!currentReleaseSession(session)) return;
  const cached = cachedReleaseCheckState();
  if (!cached || releaseStateTime(cached) <= releaseStateTime(server)) {
    rememberReleaseCheckState(session, server);
    return;
  }
  try {
    const restored = await api(releaseStatePath, {
      method: "PUT",
      json: {
        expected_server_fingerprint: server.fingerprint,
        state: cached.state,
      },
    });
    if (!currentReleaseSession(session)) return;
    rememberReleaseCheckState(session, restored);
    showToast("New-release progress restored after server restart", "ok");
  } catch (error) {
    if (!currentReleaseSession(session)) return;
    if (error.status !== 409) throw error;
    rememberReleaseCheckState(session, await api(releaseStatePath));
  }
}

export function reconcileReleaseCheckState() {
  const session = releaseStateSession;
  if (!session.reconciliation) {
    session.reconciliation = reconcileReleaseState(session).finally(() => {
      session.reconciliation = null;
    });
  }
  return session.reconciliation;
}

function syncReleaseCheckStateCache() {
  const session = releaseStateSession;
  if (!session.sync) {
    const query = session.fingerprint
      ? `?known_fingerprint=${encodeURIComponent(session.fingerprint)}`
      : "";
    session.sync = api(releaseStatePath + query)
      .then((snapshot) => rememberReleaseCheckState(session, snapshot))
      .finally(() => {
        session.sync = null;
      });
  }
  return session.sync;
}

function renderReleaseCheckSummary(job, results) {
  if (typeof job.total !== "number") return "";
  const actions = new Set(["added", "would add"]);
  const wine = results.filter((item) =>
    actions.has(item.wine_cellar_action),
  ).length;
  const vintage = results.filter((item) =>
    actions.has(item.new_vintage_action),
  ).length;
  return `<div class="blast-summary">
    <div><strong>${esc(job.processed || 0)}/${esc(job.total)}</strong><span>Artists</span></div>
    <div><strong>${wine}</strong><span>Wine Cellar</span></div>
    <div><strong>${vintage}</strong><span>New Vintage</span></div>
  </div>`;
}

function renderReleaseCheckWindow(job) {
  const start = job.release_check_checked_from;
  const end = job.release_check_checked_through;
  if (!start || !end) return "";
  const parts = [`Release window: ${start} through ${end}`];
  if (job.release_check_resumed) parts.push("resumed");
  const duplicates = job.release_check_wine_cellar_duplicates_removed;
  if (typeof duplicates === "number") {
    const action = job.dry_run ? "would be normalized" : "normalized";
    parts.push(`${duplicates} duplicate Wine Cellar track(s) ${action}`);
  }
  return `<div class="playlist-dates">${esc(parts.join(" · "))}</div>`;
}

function renderReleaseCheckDecision(item) {
  const action =
    item.reason ||
    `Wine Cellar: ${item.wine_cellar_action} · New Vintage: ${item.new_vintage_action}`;
  const linked = item.linked_future_release
    ? ` · announced for ${item.linked_future_release}`
    : "";
  return `<div class="blast-selection">
    <div class="blast-selection-title">${esc(`#${item.artist_rank} ${item.artist} · ${item.release}`)}</div>
    <div class="blast-selection-match">${esc(`${item.release_date} · ${item.release_type}${linked}`)}</div>
    <div class="blast-selection-meta">${esc(item.first_track || "No playable first track")} · ${esc(action)}</div>
  </div>`;
}

function renderReleaseCheckArtist(candidate) {
  const exact = candidate.exact_name ? "Exact name · " : "";
  const popularity = candidate.popularity ?? "?";
  const followers = candidate.followers?.toLocaleString() ?? "?";
  return `<button class="ghost" data-action="releaseCheckChoice" data-choice="${esc(candidate.spotify_id)}">
    <span class="new-wine-option-name">${esc(candidate.name)}</span>
    <span class="new-wine-option-meta">${exact}Popularity ${esc(popularity)} · ${esc(followers)} followers</span>
  </button>`;
}

function renderReleaseCheckArtistChoices(choice) {
  return (
    (choice.artist_candidates || []).map(renderReleaseCheckArtist).join("") +
    `<div class="analysis-actions">
      <input id="releaseCheckSearch" type="text" aria-label="Spotify artist search" placeholder="New Spotify artist search" style="margin:0" />
      <button class="ghost" data-action="releaseCheckSearch">Search</button>
    </div>`
  );
}

function renderReleaseCheckReview(choice) {
  const tags = choice.tags?.length ? ` · ${choice.tags.join(" / ")}` : "";
  const add = choice.unattached_single ? "Add to Wine Cellar" : "Add";
  const pending = choice.unattached_single
    ? '<button class="ghost" data-action="releaseCheckChoice" data-choice="pending">Keep pending</button>'
    : "";
  const unattached = choice.unattached_single
    ? " · not tied to an announced album or EP"
    : "";
  return `<div class="blast-selection">
    <div class="blast-selection-title">${esc(choice.release)}</div>
    <div class="blast-selection-match">${esc(`${choice.release_date} · ${choice.release_type}${tags}`)}</div>
    <div class="blast-selection-meta">First track: ${esc(choice.first_track)} ·
      ${esc((choice.destinations || []).join(", "))}${unattached}</div>
  </div>
  <div class="btns">
    <button class="primary" data-action="releaseCheckChoice" data-choice="add">${add}</button>
    ${pending}
    <button class="ghost" data-action="releaseCheckChoice" data-choice="skip">Skip permanently</button>
  </div>`;
}

function renderReleaseCheckChoice(choice) {
  if (!choice) return "";
  const artist = choice.kind === "artist";
  const title = artist
    ? `Map #${choice.artist_rank} ${choice.artist}`
    : `Review ${choice.release_type} by ${choice.artist}`;
  const options = artist
    ? renderReleaseCheckArtistChoices(choice)
    : renderReleaseCheckReview(choice);
  const artistSkip = artist
    ? `<button class="ghost" data-action="releaseCheckChoice" data-choice="skip">Skip this run</button>
      <button class="ghost" data-action="releaseCheckChoice" data-choice="skip-artist">Skip permanently</button>`
    : "";
  return `<div class="new-wine-choice">
    <div class="new-wine-choice-title">${esc(title)}</div>
    <div class="blast-selection-match">${esc(choice.artist_scrobbles)} Last.fm scrobbles</div>
    <div class="new-wine-options">${options}</div>
    <div class="btns">${artistSkip}
      <button class="danger" data-action="releaseCheckChoice" data-choice="quit">Quit and resume later</button>
    </div>
  </div>`;
}

function renderReleaseCheckProgress(output, job) {
  const results = job.release_check_results || [];
  const rows = results.map(renderReleaseCheckDecision).join("");
  const decisions = rows
    ? `<div class="new-wine-refill">
    <div class="new-wine-choice-title">Release decisions</div>${rows}</div>`
    : "";
  const choice = job.release_check_pending_choice;
  const key = choice ? JSON.stringify([job.job_id, choice]) : "";
  renderChoiceProgress(
    output,
    `<div class="analysis-state">${esc(playlistJobState(job))}</div>` +
      renderReleaseCheckSummary(job, results) +
      renderReleaseCheckWindow(job) +
      decisions +
      renderReleaseCheckChoice(choice) +
      renderLog(job.logs || []),
    key,
  );
}

function notifyReleaseCheckFinished(job) {
  if (job.status === "completed") showToast("New-release check finished", "ok");
  else if (job.status === "paused" || job.status === "cancelled")
    showToast(job.detail || "New-release check stopped", "ok");
  else showToast(`New-release check ${job.status}`, "err");
}

export const releaseCheckJob = new PlaylistJob({
  path: "/commands/check-new-releases",
  command: "check_new_releases",
  outputId: "releaseCheckProgress",
  startAction: "startReleaseCheck",
  stopAction: "cancelReleaseCheck",
  dryRunId: "releaseCheckDryRun",
  lockDryRun: true,
  reconnected: "Reconnected to new-release check",
  startError: "Could not start new-release check",
  stopError: "Could not stop new-release check",
  pollError: "Could not read new-release progress",
  restoreError: "Could not restore new-release progress",
  beforeLaunch: reconcileReleaseCheckState,
  afterPoll: syncReleaseCheckStateCache,
  renderProgress: renderReleaseCheckProgress,
  onTerminal: notifyReleaseCheckFinished,
});

export function resetReleaseCheck() {
  releaseStateSession = { fingerprint: null, sync: null, reconciliation: null };
  releaseCheckJob.reset();
}

export const releaseCheckActions = {
  startReleaseCheck() {
    const dryRun = releaseCheckJob.dryRun.checked;
    if (
      !dryRun &&
      !confirm("Check releases and add approved tracks to Spotify?")
    )
      return;
    return releaseCheckJob.launch(new URLSearchParams({ dry_run: dryRun }));
  },
  releaseCheckChoice(button) {
    return releaseCheckJob.submitChoice(
      button,
      { choice: button.dataset.choice },
      "Could not submit release-check choice",
    );
  },
  releaseCheckSearch(button) {
    const field = document.getElementById("releaseCheckSearch");
    const search = field?.value.trim();
    if (!search) {
      showToast("Enter a Spotify artist search", "err");
      field?.focus();
      return;
    }
    return releaseCheckJob.submitChoice(
      button,
      { choice: `search:${search}` },
      "Could not search Spotify artists",
    );
  },
  cancelReleaseCheck() {
    return releaseCheckJob.cancel();
  },
};
