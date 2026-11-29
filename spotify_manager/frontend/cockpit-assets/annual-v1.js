import {
  PlaylistJob,
  retainMatchingPrompt,
  trackMatchChoice,
} from "./playlist-job-v1.js";
import { loadServerFilesStatus } from "./signal-board-v1.js";
import { esc, renderResult } from "./ui-v1.js";

const rankingKinds = ["tracks", "albums", "artists"];
const renderedMarkup = new WeakMap();

function annualProgress(output) {
  if (output.firstElementChild?.classList.contains("annual-progress")) {
    return output.firstElementChild;
  }
  const headings = rankingKinds
    .map(
      (kind) => `
    <details data-ranking="${kind}" hidden>
      <summary></summary>
      <ol></ol>
    </details>
  `,
    )
    .join("");
  renderResult(
    output,
    `<div class="annual-progress">
    <div class="analysis-state"></div>
    <div class="annual-rankings">${headings}</div>
    <div class="annual-match"></div>
    <div class="analysis-log" role="log"></div>
  </div>`,
  );
  return output.firstElementChild;
}

function updateMarkup(element, markup) {
  if (renderedMarkup.get(element) === markup) return;
  renderedMarkup.set(element, markup);
  element.innerHTML = markup;
}

function markerLink(uri) {
  const prefix = "spotify:track:";
  if (typeof uri !== "string" || !uri.startsWith(prefix)) return "";
  const id = encodeURIComponent(uri.slice(prefix.length));
  return ` · <a href="https://open.spotify.com/track/${id}" target="_blank" rel="noopener noreferrer">Spotify marker</a>`;
}

function rankingRow(kind, item) {
  const name = kind === "artists" ? "" : ` — ${esc(item.name)}`;
  const match =
    item.dropped === true ? " · dropped (no match)" : markerLink(item.uri);
  return `<li>${esc(item.artist)}${name} · ${esc(item.scrobbles)} scrobbles${match}</li>`;
}

function updateRankings(progress, { plan, year } = {}) {
  for (const kind of rankingKinds) {
    const items = plan?.[kind] ?? [];
    const section = progress.querySelector(`[data-ranking="${kind}"]`);
    section.hidden = !items.length;
    const summary = section.querySelector("summary");
    const title = `Top ${kind} · ${year ?? ""}`;
    if (summary.textContent !== title) summary.textContent = title;
    updateMarkup(
      section.querySelector("ol"),
      items.map((item) => rankingRow(kind, item)).join(""),
    );
  }
}

function renderAnnualProgress(output, job) {
  const progress = annualProgress(output);
  const state = progress.querySelector(".analysis-state");
  const label = `${job.dry_run ? "Dry run · " : ""}${job.status} · ${job.detail || "Starting"}`;
  if (state.textContent !== label) state.textContent = label;
  updateRankings(progress, job.new_year_result ?? undefined);

  const match = progress.querySelector(".annual-match");
  if (!retainMatchingPrompt(match, job)) {
    updateMarkup(match, trackMatchChoice("newYear", job));
  }
  const log = progress.querySelector(".analysis-log");
  updateMarkup(
    log,
    (job.logs ?? [])
      .map(
        ({ message }) => `<div class="annual-log-line">${esc(message)}</div>`,
      )
      .join(""),
  );
}

export const annualJob = new PlaylistJob({
  kind: "newYear",
  path: "/commands/new-year",
  command: "new_year",
  matchEndpoint: "match",
  outputId: "newYearProgress",
  startAction: "startNewYear",
  stopAction: "cancelNewYear",
  dryRunId: "newYearDryRun",
  lockDryRun: true,
  reconnected: "Reconnected to annual routines",
  restoreError: "Could not restore annual routine progress",
  startError: "Could not start annual routines",
  stopError: "Could not stop annual routines",
  onTerminal: loadServerFilesStatus,
  renderProgress: renderAnnualProgress,
});

export function startAnnualRoutines() {
  const dryRun = annualJob.dryRun.checked;
  if (
    !dryRun &&
    !confirm("Run New Year's routines and apply the planned Spotify changes?")
  )
    return;
  return annualJob.launch(new URLSearchParams({ dry_run: String(dryRun) }));
}
