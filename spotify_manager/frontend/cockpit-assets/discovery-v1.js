import { anniversaryDates, PlaylistJob } from "./playlist-job-v1.js";
import { esc, showToast } from "./ui-v1.js";

function describeFoundArt(job) {
  const dates = anniversaryDates(job);
  if (!job.week_start) return dates;
  return `${dates}<div class="playlist-dates">
    <div>Listening week: ${esc(job.week_start)}</div>
    <div>History: ${esc(job.history_scrobbles ?? 0)} scrobbles across
      ${esc(job.history_tracks ?? 0)} tracks · ${esc(job.live_scrobbles_added ?? 0)} new</div>
    <div>Candidates: ${esc(job.candidate_count ?? 0)}</div>
  </div>`;
}

function foundArtSelection(item, dryRun) {
  const actionClass = String(item.action || "").replace(/\s+/g, "-");
  const action = dryRun && item.action === "added" ? "would add" : item.action;
  const spotifyScore =
    typeof item.track_similarity === "number"
      ? ` · ${Math.round(item.track_similarity * 100)}% Spotify match`
      : "";
  const seeds = item.supporting_seeds?.length ?? 0;
  return `<div class="blast-selection">
    <div class="blast-selection-title">${esc(item.artist)} · ${esc(item.track)}</div>
    <div class="blast-selection-match">${esc(item.spotify_match || "No unliked qualifying Spotify match")}</div>
    <div class="blast-selection-meta">base #${esc(item.base_rank)}
      · weekly ${esc(Number(item.weekly_rank || 0).toFixed(3))}
      · score ${esc(Number(item.score || 0).toFixed(3))}
      · best ${esc(Math.round(Number(item.best_match || 0) * 100))}%
      · ${seeds} ${seeds === 1 ? "seed" : "seeds"}${spotifyScore}
      · <span class="blast-action ${esc(actionClass)}">${esc(action)}</span>
    </div>
  </div>`;
}

function foundArtSelections(job) {
  return (job.found_art_results ?? [])
    .map((item) => foundArtSelection(item, job.dry_run))
    .join("");
}

export const foundArtJob = new PlaylistJob({
  kind: "found",
  path: "/commands/found-art",
  command: "found_art",
  matchEndpoint: "match",
  outputId: "foundArtProgress",
  startAction: "startFoundArt",
  stopAction: "cancelFoundArt",
  dryRunId: "foundArtDryRun",
  lockDryRun: true,
  reconnected: "Reconnected to Found Art",
  startError: "Could not start Found Art",
  stopError: "Could not stop Found Art",
  finished: "Found Art finished",
  describe: describeFoundArt,
  selections: foundArtSelections,
});

function startFoundArt() {
  const input = document.getElementById("foundArtCount");
  const count = Number(input.value);
  if (!Number.isInteger(count) || count < 1) {
    showToast("Enter a positive whole number", "err");
    input.focus();
    return;
  }
  const dryRun = foundArtJob.dryRun.checked;
  if (
    !dryRun &&
    !confirm("Run Found Art and add tracks to its Spotify playlist?")
  )
    return;
  return foundArtJob.launch(new URLSearchParams({ count, dry_run: dryRun }));
}

export const discoveryActions = {
  startFoundArt,
  cancelFoundArt() {
    return foundArtJob.cancel();
  },
  openGenreReveal() {
    window.location.assign("/genre-reveal");
  },
};
