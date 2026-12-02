import {
  PlaylistJob,
  playlistJobState,
  renderChoiceProgress,
  renderLog,
} from "./playlist-job-v1.js";
import { esc, showToast } from "./ui-v1.js";

const discographyOutput = document.getElementById("discographyProgress");
const discographyReleaseInput = "[data-discography-release-id]";

function renderDiscographySummary(job) {
  if (typeof job.discography_total_releases !== "number") return "";
  return `<div class="blast-summary">
    <div><strong>${esc((job.discography_results || []).length)}</strong><span>Artists</span></div>
    <div><strong>${esc(job.discography_total_releases)}</strong><span>Releases</span></div>
    <div><strong>${esc(job.discography_days)}</strong><span>Days</span></div>
  </div>`;
}

function renderDiscographyQueues(job) {
  if (!job.discography_start_queue) return "";
  const openSlots = job.discography_open_slots
    ? ` · ${job.discography_open_slots} open slots`
    : "";
  return `<div class="playlist-dates">Starts with ${esc(job.discography_start_queue)}
    · next run ${esc(job.discography_next_queue || "-")}${esc(openSlots)}</div>`;
}

function discographyAlbumLink(id, label) {
  const url = "https://open.spotify.com/album/" + encodeURIComponent(id);
  return `<a href="${url}" target="_blank" rel="noopener">${esc(label)}</a>`;
}

function renderDiscographyResult(item) {
  const releases = (item.release_names || []).map((name, index) => {
    const id = item.release_ids?.[index];
    return id ? discographyAlbumLink(id, name) : esc(name);
  });
  return `<div class="blast-selection">
    <div class="blast-selection-title">${esc(item.artist)}</div>
    <div class="blast-selection-match">${esc(item.queue)} ·
      ${esc(item.releases)} ${item.releases === 1 ? "release" : "releases"} ·
      ${esc(item.days)} ${item.days === 1 ? "day" : "days"}</div>
    <div class="blast-selection-meta">${releases.join(" · ")}</div>
  </div>`;
}

function renderDiscographyDecision(label, value, style, requestId) {
  return `<button class="${style}" data-action="discographyChoice"
    data-choice="${esc(value)}" data-request-id="${esc(requestId)}">${esc(label)}</button>`;
}

function renderDiscographyArtist(candidate, requestId) {
  const metadata = [];
  if (candidate.popularity != null)
    metadata.push("popularity " + candidate.popularity);
  if (candidate.followers != null)
    metadata.push(candidate.followers.toLocaleString() + " followers");
  const label = [candidate.name, ...metadata].join(" · ");
  return renderDiscographyDecision(
    label,
    candidate.spotify_id,
    "ghost",
    requestId,
  );
}

function renderDiscographyArtists(choice) {
  const rows = (choice.artist_candidates || []).map((artist) =>
    renderDiscographyArtist(artist, choice.request_id),
  );
  return `<div class="new-wine-choice">
    <div class="new-wine-choice-title">Map ${esc(choice.artist)} from Last.fm to Spotify</div>
    <div class="btns">${rows.join("")}
      ${renderDiscographyDecision("Quit", "quit", "danger", choice.request_id)}
    </div>
  </div>`;
}

function renderDiscographyRelease(release, checked) {
  const metadata = [
    release.release_type,
    release.release_date,
    `${release.total_tracks} tracks`,
    release.saved && "saved",
    release.default && "default",
    release.linked && "added by link",
    release.artists?.join(", "),
  ].filter(Boolean);
  return `<label class="discography-release-row">
    <input type="checkbox" data-discography-release-id="${esc(release.spotify_id)}"${checked ? " checked" : ""} />
    <span><span class="new-wine-option-name">${esc(release.name)}</span>
      <span class="new-wine-option-meta">${esc(metadata.join(" · "))}</span>
      ${discographyAlbumLink(release.spotify_id, "Open in Spotify")}
    </span>
  </label>`;
}

function renderDiscographyLinks(choice) {
  const remaining = choice.remaining_slots;
  const unit =
    remaining === 1 ? "release slot remains" : "release slots remain";
  const slots =
    typeof remaining === "number" ? `${remaining} ${unit} in this week. ` : "";
  const notices = (choice.notices || []).map(
    (notice) =>
      `<div class="playlist-dates" role="status">${esc(notice)}</div>`,
  );
  return `<div class="playlist-dates">${esc(slots)}Add album links before confirming this artist.
      Extra albums can extend the plan to the next multiple of 10.</div>
    ${notices.join("")}
    <label for="discographyAlbumLinks">Spotify album links or URIs</label>
    <textarea class="discography-links" id="discographyAlbumLinks" placeholder="Paste one or more album links or URIs"></textarea>
    <button class="ghost" data-action="addDiscographyAlbums" data-request-id="${esc(choice.request_id)}">Add albums</button>`;
}

function renderDiscographyChecklist(choice) {
  const selectedIds = new Set(choice.default_release_ids || []);
  const rows = (choice.releases || []).map((release) =>
    renderDiscographyRelease(release, selectedIds.has(release.spotify_id)),
  );
  const additions =
    choice.kind === "release_review" ? renderDiscographyLinks(choice) : "";
  return `<div class="new-wine-choice">
    <div class="new-wine-choice-title">${esc(choice.artist)} · ${esc(choice.queue)}</div>
    <div class="slow-listening-order">${rows.join("")}</div>
    <div class="playlist-dates" id="discographySelectedCount" aria-live="polite"></div>
    ${additions}
    <div class="btns">
      <button class="primary" data-action="submitDiscographyReleases" data-request-id="${esc(choice.request_id)}">Use selected releases</button>
      ${renderDiscographyDecision("No releases", "none", "ghost", choice.request_id)}
      ${renderDiscographyDecision("Quit", "quit", "danger", choice.request_id)}
    </div>
  </div>`;
}

function renderDiscographyChoice(choice) {
  switch (choice?.kind) {
    case "artist":
      return renderDiscographyArtists(choice);
    case "releases":
    case "release_review":
      return renderDiscographyChecklist(choice);
    case "confirm":
      return `<div class="new-wine-choice">
        <div class="new-wine-choice-title">Remove the planned artists from their source queues and Queue 3 where applicable?</div>
        <div class="btns">
          ${renderDiscographyDecision("Remove artists", "apply", "primary", choice.request_id)}
          ${renderDiscographyDecision("Keep markers", "keep", "ghost", choice.request_id)}
          ${renderDiscographyDecision("Quit", "quit", "danger", choice.request_id)}
        </div>
      </div>`;
    default:
      return "";
  }
}

function selectedDiscographyReleases() {
  return Array.from(
    discographyOutput.querySelectorAll(discographyReleaseInput + ":checked"),
    (input) => input.dataset.discographyReleaseId,
  );
}

function updateDiscographyCount() {
  const display = document.getElementById("discographySelectedCount");
  if (!display) return;
  const count = selectedDiscographyReleases().length;
  const text = `${count} selected · ${count / 2} ${count === 2 ? "day" : "days"}`;
  if (display.textContent !== text) display.textContent = text;
}

function renderDiscographyProgress(output, job) {
  const choice = job.discography_pending_choice;
  const key = choice
    ? JSON.stringify([job.job_id, choice.request_id || choice])
    : "";
  renderChoiceProgress(
    output,
    `<div class="analysis-state">${esc(playlistJobState(job))}</div>` +
      renderDiscographySummary(job) +
      renderDiscographyQueues(job) +
      (job.discography_results || []).map(renderDiscographyResult).join("") +
      renderDiscographyChoice(choice) +
      renderLog(job.logs || []),
    key,
  );
  updateDiscographyCount();
}

function notifyDiscographyFinished(job) {
  if (job.status === "completed") showToast("Discography plan finished", "ok");
  else if (job.status === "paused" || job.status === "cancelled")
    showToast(job.detail || "Discography planning stopped", "ok");
  else showToast(`Discography planning ${job.status}`, "err");
}

export const discographyJob = new PlaylistJob({
  path: "/commands/plan-discographies",
  command: "plan_discographies",
  outputId: "discographyProgress",
  startAction: "startDiscography",
  stopAction: "cancelDiscography",
  dryRunId: "discographyDryRun",
  lockDryRun: true,
  reconnected: "Reconnected to discography planning",
  startError: "Could not start discography planning",
  pollError: "Could not read discography progress",
  stopError: "Could not stop discography planning",
  restoreError: "Could not restore discography progress",
  renderProgress: renderDiscographyProgress,
  onTerminal: notifyDiscographyFinished,
});

export const discographyActions = {
  startDiscography() {
    const dryRun = discographyJob.dryRun.checked;
    return discographyJob.launch(new URLSearchParams({ dry_run: dryRun }));
  },
  submitDiscographyReleases(button) {
    const selected = selectedDiscographyReleases();
    return discographyJob.submitChoice(
      button,
      {
        choice: selected.length ? "select" : "none",
        release_ids: selected,
        request_id: button.dataset.requestId || null,
      },
      "Could not submit release selection",
    );
  },
  addDiscographyAlbums(button) {
    const field = document.getElementById("discographyAlbumLinks");
    const references = (field?.value.trim() || "")
      .split(/[\s,;]+/)
      .filter(Boolean);
    if (!references.length) {
      showToast("Enter one or more Spotify album links", "err");
      field?.focus();
      return;
    }
    return discographyJob.submitChoice(
      button,
      {
        choice: "add",
        release_ids: selectedDiscographyReleases(),
        album_references: references,
        request_id: button.dataset.requestId,
      },
      "Could not add album links",
    );
  },
  discographyChoice(button) {
    return discographyJob.submitChoice(
      button,
      {
        choice: button.dataset.choice,
        request_id: button.dataset.requestId || null,
      },
      "Could not submit discography choice",
    );
  },
  cancelDiscography() {
    return discographyJob.cancel();
  },
};

discographyOutput.addEventListener("change", (event) => {
  if (event.target.matches(discographyReleaseInput)) updateDiscographyCount();
});
