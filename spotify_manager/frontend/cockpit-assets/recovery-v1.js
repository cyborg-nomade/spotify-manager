import { anniversaryDates, PlaylistJob } from "./playlist-job-v1.js";
import { esc, showToast } from "./ui-v1.js";

function selectedTracks(job) {
  return (job.selections || [])
    .map((item) => {
      const trackScore =
        typeof item.track_similarity === "number"
          ? ` · ${Math.round(item.track_similarity * 100)}% track`
          : "";
      const albumScore =
        typeof item.album_similarity === "number"
          ? `${Math.round(item.album_similarity * 100)}% album`
          : "album n/a";
      const liked =
        typeof item.liked === "boolean"
          ? item.liked
            ? " · liked"
            : " · unliked"
          : "";
      return `<div class="blast-selection">
      <div class="blast-selection-title">${esc(item.selected_date)} · ${esc(item.lastfm_scrobble)}</div>
      <div class="blast-selection-match">${esc(item.spotify_match || "No qualifying Spotify match")}</div>
      <div class="blast-selection-meta">page ${esc(item.page)}/${esc(item.total_pages)}
        · ${esc(item.direction)} · #${esc(item.position)}${liked}${trackScore} · ${albumScore} ·
        ${resultAction(item.action, job.dry_run)}
      </div>
    </div>`;
    })
    .join("");
}

function resultAction(value, dryRun) {
  const style = String(value || "").replace(/\s+/g, "-");
  const label = dryRun && value === "added" ? "would add" : value;
  return `<span class="blast-action ${esc(style)}">${esc(label)}</span>`;
}

function dormantArtists(job) {
  return (job.dormant_artist_results || [])
    .map((item) => {
      const target = item.track
        ? `${item.spotify_artist} · ${item.track}`
        : item.spotify_artist || "No unambiguous Spotify mapping";
      const popularity =
        typeof item.popularity === "number"
          ? ` · popularity ${item.popularity}`
          : "";
      return `<div class="blast-selection">
      <div class="blast-selection-title">${esc(item.artist)}</div>
      <div class="blast-selection-match">${esc(target)}</div>
      <div class="blast-selection-meta">${esc(item.scrobbles)} scrobbles${popularity} ·
        ${resultAction(item.action, job.dry_run)}
      </div>
    </div>`;
    })
    .join("");
}

function dormantYears(job) {
  if (!job.dormant_artist_years?.length) return anniversaryDates(job);
  return `<div class="playlist-dates">
    <div>History years: ${esc(job.dormant_artist_years.join(", "))}</div>
    <div>Excluded current year: ${esc(job.dormant_artist_current_year)}
      · candidates: ${esc(job.candidate_count || 0)}
      · already represented: ${esc(job.dormant_artist_represented || 0)}</div>
  </div>`;
}

const blast = new PlaylistJob({
  kind: "blast",
  path: "/commands/blast-from-the-past",
  command: "blast_from_the_past",
  matchEndpoint: "choice",
  outputId: "blastProgress",
  startAction: "startBlast",
  stopAction: "cancelBlast",
  dryRunId: "blastDryRun",
  reconnected: "Reconnected to playlist routine",
  startError: "Could not start playlist routine",
  finished: "Blast from the Past finished",
  describe: anniversaryDates,
  selections: selectedTracks,
});

const artists = new PlaylistJob({
  kind: "blastArtists",
  path: "/commands/blast-from-the-past-artists",
  command: "blast_from_the_past_artists",
  matchEndpoint: "choice",
  outputId: "blastArtistsProgress",
  startAction: "startBlastArtists",
  stopAction: "cancelBlastArtists",
  dryRunId: "blastArtistsDryRun",
  reconnected: "Reconnected to dormant-artist recovery",
  startError: "Could not start dormant-artist recovery",
  finished: "Dormant artists added",
  describe: dormantYears,
  selections: dormantArtists,
});

const daily = new PlaylistJob({
  kind: "daily",
  path: "/commands/daily-mind-radio",
  command: "daily_mind_radio",
  matchEndpoint: "choice",
  outputId: "dailyMindRadioProgress",
  startAction: "startDailyMindRadio",
  stopAction: "cancelDailyMindRadio",
  dryRunId: "dailyMindRadioDryRun",
  reconnected: "Reconnected to Daily Mind Radio",
  startError: "Could not start Daily Mind Radio",
  finished: "Daily Mind Radio finished",
  describe: anniversaryDates,
  selections: selectedTracks,
});

const recoveryJobs = new Map([
  ["blast", blast],
  ["blastArtists", artists],
  ["daily", daily],
]);

export function recoveryJob(kind) {
  return recoveryJobs.get(kind);
}

export function restoreRecoveryJobs() {
  for (const job of recoveryJobs.values()) job.restore();
}

export function resetRecoveryJobs() {
  for (const job of recoveryJobs.values()) job.reset();
}

function mode(button) {
  const count = button.dataset.blastMode === "count";
  for (const item of document.querySelectorAll('[data-action="blastMode"]')) {
    const active = item === button;
    item.classList.toggle("active", active);
    item.setAttribute("aria-pressed", String(active));
  }
  document.getElementById("blastCountControl").hidden = !count;
  document.getElementById("blastMaximumControl").hidden = count;
}

function startBlast() {
  const selected = document.querySelector('[data-action="blastMode"].active');
  const count = selected.dataset.blastMode === "count";
  const input = document.getElementById(count ? "blastCount" : "blastMaximum");
  const value = Number(input.value);
  if (!Number.isInteger(value) || value < 1) {
    showToast("Enter a positive whole number", "err");
    input.focus();
    return;
  }
  const params = new URLSearchParams({
    [count ? "count" : "max_playlist_length"]: value,
  });
  return launchRecovery(
    blast,
    "Run A blast from the past and add tracks to its Spotify playlist?",
    params,
  );
}

function launchRecovery(job, confirmation, params = new URLSearchParams()) {
  const dryRun = job.dryRun.checked;
  if (!dryRun && !confirm(confirmation)) return;
  params.set("dry_run", String(dryRun));
  return job.launch(params);
}

export const recoveryActions = {
  blastMode: mode,
  startBlast,
  startBlastArtists() {
    return launchRecovery(
      artists,
      "Add tracks by dormant artists to A blast from the past?",
    );
  },
  startDailyMindRadio() {
    return launchRecovery(
      daily,
      "Run Daily Mind Radio and add tracks to its Spotify playlist?",
    );
  },
  cancelBlast() {
    return blast.cancel();
  },
  cancelBlastArtists() {
    return artists.cancel();
  },
  cancelDailyMindRadio() {
    return daily.cancel();
  },
};
