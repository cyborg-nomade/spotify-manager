import {
  PlaylistJob,
  playlistJobState,
  renderChoiceProgress,
  renderLog,
  trackMatchChoice,
} from "./playlist-job-v1.js";
import { esc, showToast } from "./ui-v1.js";

const selectionModes = [
  ["lastfm_top_tracks", "Last.fm top tracks", "Up to 10 most-scrobbled tracks"],
  [
    "spotify_top_tracks",
    "Spotify popular tracks",
    "Up to 10 current top tracks",
  ],
  ["album", "Album or EP", "Choose one complete studio release"],
];

function renderSomethingOldHistory(job) {
  if (typeof job.history_scrobbles !== "number" || !job.something_old_action)
    return "";
  return `<div class="playlist-dates">History: ${esc(job.history_scrobbles)} scrobbles
    · ${esc(job.live_scrobbles_added || 0)} new</div>`;
}

function renderSomethingOldRanking(entries) {
  if (!entries.length) return "";
  const rows = entries.map(
    (entry, index) => `<div class="blast-selection">
    <div class="blast-selection-title">${index + 1}. ${esc(entry.artist)}</div>
    <div class="blast-selection-meta">${esc(entry.scrobbles)} scrobbles
      · average ${esc(entry.average_scrobble_date)}</div>
  </div>`,
  );
  return `<div class="new-wine-refill">
    <div class="new-wine-choice-title">Golden Oldies</div>${rows.join("")}
  </div>`;
}

function renderSomethingOldTracks(job) {
  const tracks = job.something_old_tracks || [];
  if (!tracks.length) return "";
  const title = job.dry_run ? "Tracks that would be added" : "Tracks added";
  const rows = tracks.map((track) => {
    const artists = (track.artists || []).join(", ");
    const count =
      typeof track.lastfm_scrobbles === "number"
        ? ` · ${esc(track.lastfm_scrobbles)} Last.fm scrobbles`
        : "";
    return `<div class="blast-selection">
      <div class="blast-selection-title">${esc(artists)} - ${esc(track.track)}</div>
      <div class="blast-selection-match">${esc(track.album || "No album")}</div>
      <div class="blast-selection-meta">${esc(track.source)}${count}</div>
    </div>`;
  });
  return `<div class="new-wine-refill">
    <div class="new-wine-choice-title">${title}</div>${rows.join("")}
  </div>`;
}

function oldChoiceButton(value, title, detail, history = "") {
  return `<button class="ghost" data-action="somethingOldChoice" data-choice="${esc(value)}">
    <span class="new-wine-option-name">${esc(title)}</span>
    <span class="new-wine-option-meta">${esc(detail)}</span>
    ${history ? `<span class="new-wine-option-meta">${esc(history)}</span>` : ""}
  </button>`;
}

function renderSomethingOldArtists(candidates) {
  return candidates
    .map((candidate) => {
      const popularity = candidate.popularity ?? "?";
      const followers =
        candidate.followers == null
          ? "?"
          : Number(candidate.followers).toLocaleString();
      const detail = `Popularity ${popularity} · ${followers} followers · ${candidate.spotify_id}`;
      return oldChoiceButton(candidate.spotify_id, candidate.name, detail);
    })
    .join("");
}

function renderSomethingOldModes(choice) {
  return selectionModes
    .map(([mode, title, detail]) => {
      const previous = choice.previous_modes?.find(
        (entry) => entry.mode === mode,
      );
      return oldChoiceButton(mode, title, detail, previous?.label);
    })
    .join("");
}

function renderSomethingOldAlbums(releases) {
  return releases
    .map((release) => {
      const edition = release.saved
        ? "saved"
        : release.plain
          ? "plain"
          : "other";
      const detail = `${release.release_date} · ${release.release_type} · ${release.total_tracks} tracks · ${edition}`;
      return oldChoiceButton(release.spotify_id, release.name, detail);
    })
    .join("");
}

function renderSomethingOldChoice(choice) {
  if (!choice) return "";
  let title = "Choose an album or EP by ";
  let previous = "";
  let options;
  if (choice.kind === "artist") {
    title = "Choose the Spotify artist for ";
    options = renderSomethingOldArtists(choice.artist_candidates || []);
  } else if (choice.kind === "mode") {
    title = "Choose what to add for ";
    options = renderSomethingOldModes(choice);
    if (choice.previous_choice_summary)
      previous = `<div class="blast-selection-meta">${esc(choice.previous_choice_summary)}</div>`;
  } else {
    options = renderSomethingOldAlbums(choice.releases || []);
  }
  return `<div class="new-wine-choice">
    <div class="new-wine-choice-title">${title}${esc(choice.artist)}</div>
    <div class="blast-selection-match">${esc(choice.scrobbles)} scrobbles
      · average ${esc(choice.average_scrobble_date)}</div>
    ${previous}<div class="new-wine-options">${options}</div>
    <div class="btns"><button class="danger" data-action="somethingOldChoice" data-choice="quit">Quit</button></div>
  </div>`;
}

function renderSomethingOldProgress(output, job) {
  const match = job.track_match_pending_choice;
  const selection = job.something_old_pending_choice;
  const prompt = match
    ? trackMatchChoice("somethingOld", job)
    : renderSomethingOldChoice(selection);
  const key = match
    ? JSON.stringify([job.job_id, "match", match.request_id])
    : selection
      ? JSON.stringify([job.job_id, "selection", selection])
      : "";
  renderChoiceProgress(
    output,
    `<div class="analysis-state">${esc(playlistJobState(job))}</div>` +
      renderSomethingOldHistory(job) +
      renderSomethingOldRanking(job.something_old_ranking || []) +
      renderSomethingOldTracks(job) +
      prompt +
      renderLog(job.logs || []),
    key,
  );
}

function notifySomethingOldFinished(job) {
  if (job.status === "completed") showToast("Something Old finished", "ok");
  else if (job.status === "paused" || job.status === "cancelled")
    showToast(job.detail || "Something Old stopped", "ok");
  else showToast("Something Old " + job.status, "err");
}

export const somethingOldJob = new PlaylistJob({
  path: "/commands/something-old",
  command: "something_old",
  matchEndpoint: "match",
  outputId: "somethingOldProgress",
  startAction: "startSomethingOld",
  stopAction: "cancelSomethingOld",
  dryRunId: "somethingOldDryRun",
  lockDryRun: true,
  reconnected: "Reconnected to Something Old",
  startError: "Could not start Something Old",
  stopError: "Could not stop Something Old",
  restoreError: "Could not restore Something Old progress",
  renderProgress: renderSomethingOldProgress,
  onTerminal: notifySomethingOldFinished,
});

export const somethingOldActions = {
  startSomethingOld() {
    const dryRun = somethingOldJob.dryRun.checked;
    if (!dryRun && !confirm("Add the Something Old selection to Spotify?"))
      return;
    return somethingOldJob.launch(new URLSearchParams({ dry_run: dryRun }));
  },
  somethingOldChoice(button) {
    return somethingOldJob.submitChoice(
      button,
      { choice: button.dataset.choice },
      "Could not submit Something Old choice",
    );
  },
  cancelSomethingOld() {
    return somethingOldJob.cancel();
  },
};
