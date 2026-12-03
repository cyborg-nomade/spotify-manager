import { spotifyLink } from "./library-v1.js?v=15";
import { isTemporaryLookupStatusError as isTemporaryStatusError } from "./lookup-status-v1.js";
import { element, number, renderTable } from "./tables-v1.js?v=7";

const $ = (id) => document.getElementById("spotify-export-" + id);
const base = "/lastfm/analytics/playlist-export";
const key = "listening-spotify-export";
let controller;
let request;
let selection;
let page;
let timer;
let progressRead;
let refreshImmediately = false;
let busy = false;
let unlocked = false;
let configured = null;

function remembered() {
  try {
    const value = sessionStorage.getItem(key);
    return /^[a-f0-9]{32}$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

function remember(identity) {
  try {
    if (identity) sessionStorage.setItem(key, identity);
    else sessionStorage.removeItem(key);
  } catch {
    // The open dialog remains usable if browser storage is disabled.
  }
  showStatusButton();
}

function showStatusButton() {
  $("resume").hidden = !unlocked || !remembered();
}

export function unlock() {
  unlocked = true;
  showStatusButton();
}

export function lock() {
  unlocked = false;
  clear();
}

function clear() {
  $("dialog").close();
  controller?.abort();
  clearTimeout(timer);
  progressRead = null;
  refreshImmediately = false;
  selection = null;
  page = null;
  busy = false;
  configured = null;
  $("items").replaceChildren();
  $("existing").replaceChildren();
  $("link").replaceChildren();
  $("summary").textContent = "";
  $("state").textContent = "";
  $("resume").hidden = true;
}

function begin(fetcher) {
  clear();
  request = fetcher;
  controller = new AbortController();
  $("dialog").showModal();
  showStatusButton();
}

export function open(source, fetcher) {
  begin(fetcher);
  selection = source;
  const albumPreview = source.source.kind === "albums";
  $("kind").replaceChildren(
    new Option("New private playlist", "new"),
    new Option(
      albumPreview
        ? "Palace of Memory · first track per album"
        : "A Blast from the Past · selected tracks",
      "existing",
    ),
  );
  if (albumPreview)
    $("kind").append(
      new Option("A Blast from the Past · review tracks", "tracks"),
    );
  $("kind").value = source.destination || "new";
  $("name").value = source.name;
  $("form").hidden = false;
  $("review").hidden = true;
  loadDestinations();
  ($("kind").value === "new" ? $("name") : $("kind")).focus();
}

export function reconnect(fetcher) {
  if (!remembered()) return;
  begin(fetcher);
  $("form").hidden = true;
  $("review").hidden = true;
  $("state").textContent = "Checking Spotify export status…";
  readProgress();
}

function showDestination() {
  const mode = $("kind").value;
  const existing = mode === "existing";
  $("kind").disabled = busy;
  $("existing").hidden = !existing || !configured;
  $("name-field").hidden = mode !== "new";
  $("name").disabled = mode !== "new";
  $("track-note").hidden = mode !== "tracks";
  $("prepare").textContent =
    mode === "tracks" ? "Open track preview" : "Review exact additions";
  $("prepare").disabled = busy || (existing && !configured);
}

function loadDestinations() {
  showDestination();
  if ($("kind").value !== "existing") {
    $("state").textContent = "";
    return;
  }
  if (configured) return;
  act(async (signal) => {
    $("state").textContent = "Checking the configured Spotify playlist…";
    const destinations = await request(
      base + "/destinations",
      { source: selection.source.kind },
      signal,
    );
    if (signal.aborted) return;
    configured = destinations[0] || null;
    if (configured)
      $("existing").textContent =
        `${configured.name} · ${configured.public ? "public" : "private"}`;
    $("state").textContent = configured
      ? ""
      : "The configured playlist is unavailable to the signed-in Spotify account.";
  });
}

function render(result) {
  page = result;
  const { status, items } = result;
  $("form").hidden = true;
  $("review").hidden = false;
  const operation = status.append
    ? `Append to ${status.public ? "public" : "private"} playlist “${status.name}”`
    : `Create private playlist “${status.name}”`;
  $("summary").textContent =
    `${operation} · ${number(status.total)} ${status.total === 1 ? "track" : "tracks"} in this order.`;
  renderTable(
    "spotify-export-items",
    ["Position", "Spotify track", "Artist or album"],
    items.map((item, index) => [
      (result.page - 1) * result.page_size + index + 1,
      spotifyLink(item.uri, item.name) || item.name,
      item.credit,
    ]),
  );
  $("page").textContent =
    `Page ${number(result.page)} of ${number(Math.ceil(status.total / result.page_size))}`;
  renderStatus(status);
  $("pagination").hidden = status.total <= result.page_size;
}

function active(status) {
  return ["running", "queued"].includes(status.stage);
}

function confirmedTracks(status) {
  return `${number(status.added)} / ${number(status.total)} tracks confirmed`;
}

function renderStatus(status) {
  if (!page) return;
  page.status = status;
  const review = status.stage === "prepared";
  $("edit").hidden = !selection || !review;
  $("confirm").hidden = !review && status.stage !== "paused";
  $("confirm").textContent = review
    ? "Confirm Spotify export"
    : "Recheck and resume";
  $("pause").hidden = !active(status);
  $("previous").disabled = busy || page.page <= 1;
  $("next").disabled = busy || page.page * page.page_size >= status.total;
  $("confirm").disabled = busy;
  $("pause").disabled = busy;
  const observed = status.observed
    ? ` · ${number(status.observed)} seen in the last batch`
    : "";
  $("state").textContent = review
    ? "Review the destination and additions before confirming."
    : `${confirmedTracks(status)}${observed}. ${status.message}`;
  $("link").replaceChildren();
  if (/^[A-Za-z0-9]{22}$/.test(status.playlist_id) && !review) {
    const link = element("a", "Open playlist in Spotify");
    link.href = "https://open.spotify.com/playlist/" + status.playlist_id;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    $("link").append(link);
  }
  clearTimeout(timer);
}

async function act(action, { observing = false } = {}) {
  if (busy || !controller) return;
  const signal = controller.signal;
  let watch = true;
  busy = true;
  showDestination();
  if (page) renderStatus(page.status);
  try {
    await action(signal);
  } catch (error) {
    if (signal.aborted || error.status === 401) return;
    if (observing && isTemporaryStatusError(error)) {
      const progress = page ? confirmedTracks(page.status) + ". " : "";
      $("state").textContent =
        progress +
        "Connection interrupted. Checking Spotify export status again…";
    } else {
      if (error.status === 404 && !selection) remember(null);
      $("state").textContent =
        error.message || "The Spotify export could not be reached.";
      watch = !observing;
    }
  } finally {
    if (!signal.aborted) {
      busy = false;
      showDestination();
      if (page) {
        $("previous").disabled = page.page <= 1;
        $("next").disabled = page.page * page.page_size >= page.status.total;
        $("confirm").disabled = false;
        $("pause").disabled = false;
      }
      if (watch) scheduleProgress();
    }
  }
}

function prepare() {
  if (!selection) return;
  if ($("kind").value === "tracks") {
    const { from, to } = selection.params;
    $("dialog").close();
    document.dispatchEvent(
      new CustomEvent("spotify-export:tracks", {
        detail: { start: from, end: to },
      }),
    );
    return;
  }
  act(async (signal) => {
    const destination =
      $("kind").value === "new"
        ? { kind: "new", name: $("name").value.trim() }
        : { kind: "existing", identity: configured.identity };
    $("state").textContent = "Preparing the exact additions…";
    const result = await request(
      base + "/plans",
      selection.params,
      signal,
      "POST",
      {
        body: { destination, source: selection.source },
      },
    );
    if (!signal.aborted) render(result);
  });
}

function fetchPage(identity, index, signal) {
  return request(base + "/plans/" + identity, { page: index }, signal);
}

async function readPage(identity, index, signal) {
  const result = await fetchPage(identity, index, signal);
  if (!signal.aborted) render(result);
}

function progressTarget() {
  if (!unlocked || document.hidden || !$("dialog").open) return null;
  if (page)
    return active(page.status)
      ? { identity: page.status.identity, index: page.page }
      : null;
  const identity = selection ? null : remembered();
  return identity ? { identity, index: 1 } : null;
}

function scheduleProgress() {
  clearTimeout(timer);
  if (!progressTarget()) return;
  timer = setTimeout(readProgress, refreshImmediately ? 0 : 1200);
  refreshImmediately = false;
}

function resumeProgress() {
  clearTimeout(timer);
  if (!progressTarget()) return;
  if (progressRead) {
    refreshImmediately = true;
    progressRead.abort();
  } else if (!busy) readProgress();
}

async function readProgressPage({ identity, index }, signal) {
  const read = new AbortController();
  progressRead = read;
  const abort = () => read.abort();
  signal.addEventListener("abort", abort, { once: true });
  try {
    const result = await fetchPage(identity, index, read.signal);
    if (read.signal.aborted) return;
    if (
      page?.status.identity === result.status.identity &&
      page.page === result.page &&
      page.page_size === result.page_size &&
      page.status.total === result.status.total
    )
      renderStatus(result.status);
    else render(result);
  } catch (error) {
    if (!read.signal.aborted) throw error;
  } finally {
    signal.removeEventListener("abort", abort);
    if (progressRead === read) progressRead = null;
  }
}

function readProgress() {
  const target = progressTarget();
  if (target)
    act((signal) => readProgressPage(target, signal), { observing: true });
}

function turnPage(index) {
  if (!page) return;
  act((signal) => readPage(page.status.identity, index, signal));
}

function changeJob(action) {
  if (!page) return;
  act(async (signal) => {
    const identity = page.status.identity;
    if (action === "confirm") remember(identity);
    const status = await request(
      base + "/plans/" + identity + "/" + action,
      null,
      signal,
      "POST",
    );
    if (!signal.aborted) renderStatus(status);
  });
}

$("form").addEventListener("submit", (event) => {
  event.preventDefault();
  prepare();
});
$("kind").addEventListener("change", loadDestinations);
$("close").addEventListener("click", () => $("dialog").close());
$("dialog").addEventListener("close", () => {
  if ($("dialog").open) return;
  clear();
  showStatusButton();
});
$("edit").addEventListener("click", () => {
  page = null;
  $("review").hidden = true;
  $("form").hidden = false;
  $("state").textContent = "";
  showDestination();
});
$("previous").addEventListener("click", () => turnPage(page.page - 1));
$("next").addEventListener("click", () => turnPage(page.page + 1));
$("confirm").addEventListener("click", () => changeJob("confirm"));
$("pause").addEventListener("click", () => changeJob("pause"));
document.addEventListener("visibilitychange", resumeProgress);
window.addEventListener("online", resumeProgress);
window.addEventListener("pageshow", resumeProgress);
