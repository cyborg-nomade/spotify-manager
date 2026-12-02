import { api, hasPassword } from "./requests-v1.js";
import {
  esc,
  isAnalysisActive,
  renderError,
  renderResult,
  setBusy,
  showToast,
} from "./ui-v1.js";

const pollDelay = 1500;
const maxPollRetryDelay = 15000;
const pollTimeout = 30000;
const retryablePollStatuses = new Set([0, 408, 429, 502, 503, 504]);

export function anniversaryDates(job) {
  if (!job.target_dates?.length) return "";
  const skipped = job.missing_dates?.length
    ? `<div class="skipped">No scrobbles: ${esc(job.missing_dates.join(", "))}</div>`
    : "";
  return `<div class="playlist-dates">
    <div>Anniversaries: ${esc(job.target_dates.join(", "))}</div>${skipped}
  </div>`;
}

export function retainMatchingPrompt(element, job) {
  const request = job.track_match_pending_choice?.request_id;
  const key = request ? JSON.stringify([job.job_id, request]) : "";
  if (key && element.dataset.trackMatchRequest === key) return true;
  element.dataset.trackMatchRequest = key;
  return false;
}

export function trackMatchChoice(kind, job) {
  const choice = job.track_match_pending_choice;
  if (!choice) return "";
  const attributes = `data-kind="${esc(kind)}" data-job-id="${esc(job.job_id)}" data-request-id="${esc(choice.request_id)}"`;
  const album = choice.kind === "album";
  const options = album ? choice.albums : choice.candidates;
  const candidates = (options || [])
    .map((candidate, index) => {
      const title = album ? candidate.album : candidate.track;
      const detail = album
        ? `${candidate.release_date} · ${candidate.release_type}`
        : candidate.album || "(no album)";
      return `<div class="blast-selection">
        <button class="ghost new-wine-option" data-action="trackMatchChoice" ${attributes} data-choice="${esc(candidate.spotify_id)}">
          <span class="new-wine-option-name">${index + 1}. ${esc(title)}</span>
          <span class="new-wine-option-meta">${esc((candidate.artists || []).join(", "))} · ${esc(detail)}</span>
        </button><a href="${esc(candidate.url)}" target="_blank" rel="noopener noreferrer" aria-label="Open ${esc(title)} in Spotify">Open in Spotify</a>
      </div>`;
    })
    .join("");
  const heading = album ? "Choose a Spotify album" : "Choose a Spotify match";
  const empty = `<p>Spotify returned no usable ${album ? "album" : "track"} results.</p>`;
  const skip = kind === "newYear" ? "No match · drop this entry" : "No match";
  return `<div class="new-wine-choice">
    <div class="new-wine-choice-title">${heading}</div>
    <div class="playlist-dates">${esc(choice.scrobble)}</div>
    <div class="new-wine-options track-match-options">${candidates || empty}</div>
    <div class="new-wine-controls endpoint-controls">
      <button class="ghost" data-action="trackMatchChoice" ${attributes} data-choice="">${skip}</button>
      <button class="danger" data-action="cancelTrackMatch" ${attributes}>Cancel routine</button>
    </div>
  </div>`;
}

function playlistSummary(job) {
  if (
    ![job.added, job.playlist_length_before, job.playlist_length_after].every(
      (value) => typeof value === "number",
    )
  )
    return "";
  return `<div class="blast-summary">
    <div><strong>${esc(job.added)}</strong><span>${job.dry_run ? "Would add" : "Added"}</span></div>
    <div><strong>${esc(job.playlist_length_before)}</strong><span>Before</span></div>
    <div><strong>${esc(job.playlist_length_after)}</strong><span>After</span></div>
  </div>`;
}

export function playlistJobState(job, resumed = false, modes = []) {
  let state = [job.dry_run && "Dry run", ...modes, job.detail || job.status]
    .filter(Boolean)
    .join(" · ");
  if (resumed) state += " · resumed";
  const retry = new Date(job.retry_at ?? "");
  if (!Number.isNaN(retry.getTime()))
    state += " · retry at " + retry.toLocaleString();
  return state;
}

export function renderProgressState(job, resumed, modes) {
  const processed = typeof job.processed === "number" ? job.processed : 0;
  const total =
    typeof job.total === "number" ? Math.max(job.total, processed) : null;
  const count = total === null ? processed : `${processed} / ${total}`;
  const meter =
    total === null
      ? '<span class="indeterminate"></span>'
      : `<span style="width:${total === 0 ? 100 : Math.min(100, Math.round((processed * 100) / total))}%"></span>`;
  const state = playlistJobState(job, resumed, modes);
  return `<div class="analysis-state">${esc(state)} · ${count}</div><div class="meter">${meter}</div>`;
}

export function renderLog(entries) {
  const rows = entries
    .map((entry) => {
      const timestamp = new Date(entry.timestamp);
      const time = Number.isNaN(timestamp.getTime())
        ? ""
        : timestamp.toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
          });
      return `<div class="analysis-log-line" data-sequence="${esc(entry.sequence)}">
      <span class="analysis-log-time">${esc(time)}</span>
      <span class="analysis-log-message">${esc(entry.message)}</span>
    </div>`;
    })
    .join("");
  const empty =
    '<div class="analysis-log-line"><span></span><span class="analysis-log-message">Waiting for activity…</span></div>';
  return `<div class="analysis-log" role="log" aria-live="polite">${rows || empty}</div>`;
}

function refreshAroundPrompt(output, prompt, html) {
  const updated = document.createElement("template");
  updated.innerHTML = html;
  const replacement = updated.content.querySelector(".new-wine-choice");
  if (replacement?.parentNode !== updated.content) return false;
  const children = [...updated.content.childNodes];
  const index = children.indexOf(replacement);
  for (const child of [...output.childNodes]) {
    if (child !== prompt) child.remove();
  }
  prompt.before(...children.slice(0, index));
  prompt.after(...children.slice(index + 1));
  return true;
}

export function renderChoiceProgress(output, html, key) {
  // Keep the current decision mounted so polling does not blur its controls.
  const retained =
    key && output.dataset.jobPrompt === key
      ? output.querySelector(":scope > .new-wine-choice")
      : null;
  const preserved = retained
    ? refreshAroundPrompt(output, retained, html)
    : false;
  if (!preserved) renderResult(output, html);
  output.dataset.jobPrompt = key;
  const log = output.querySelector(".analysis-log");
  log.scrollTop = log.scrollHeight;
  return preserved;
}

function actionButton(scope, action) {
  return scope.querySelector(`[data-action="${action}"]`);
}

function conflictJobId(error, command) {
  const detail = error.data?.detail;
  if (error.status !== 409 || !detail?.job_id) return null;
  return command === undefined || detail.command === command
    ? detail.job_id
    : null;
}

export class PlaylistJob {
  #job = null;
  #monitor = null;
  #reconnectNotice = null;
  #generation = 0;
  #submission = null;
  #startButtons;

  constructor(config) {
    this.config = config;
    const scope = config.scope ?? document;
    this.start = actionButton(scope, config.startAction);
    this.#startButtons = [this.start];
    if (config.secondaryStartAction) {
      const secondary = actionButton(scope, config.secondaryStartAction);
      if (secondary) this.#startButtons.push(secondary);
    }
    this.stop = actionButton(scope, config.stopAction);
    this.output = document.getElementById(config.outputId);
    this.dryRun = config.dryRunId
      ? document.getElementById(config.dryRunId)
      : null;
    document.addEventListener("visibilitychange", () => this.#refreshPolling());
    window.addEventListener("pagehide", () => this.#pausePolling());
    for (const event of ["pageshow", "focus", "online", "offline"]) {
      window.addEventListener(event, () => this.#refreshPolling());
    }
  }

  get status() {
    return this.#job?.status;
  }

  async launch(
    parameters,
    {
      label = "Starting…",
      errorMessage = this.config.startError,
      command = this.config.command,
      reconnected = this.config.reconnected,
    } = {},
  ) {
    if (this.start.dataset.busy === "true") return;
    const generation = this.#interrupt();
    this.#submission = null;
    this.#setStartBusy(true, label);
    try {
      if (this.config.beforeLaunch) {
        await this.config.beforeLaunch();
        if (!this.#current(generation)) return;
      }
      const query = parameters.toString();
      const path = this.#commandPath(command);
      const job = await api(query ? `${path}?${query}` : path, {
        method: "POST",
      });
      if (this.#current(generation)) await this.#follow(job, generation);
    } catch (error) {
      if (!this.#current(generation)) return;
      const id = conflictJobId(error, command);
      if (id) {
        if (await this.#watchJob(id, command, generation))
          showToast(reconnected, "ok");
        return;
      }
      this.#showError(error, errorMessage);
    }
  }

  attach(job) {
    if (
      this.start.dataset.busy === "true" ||
      this.#job?.job_id === job.job_id ||
      !hasPassword()
    )
      return false;
    void this.#follow(job, this.#interrupt());
    return true;
  }

  async restore() {
    if (this.start.dataset.busy === "true") return;
    const generation = this.#interrupt();
    try {
      const paths = [this.#jobUrl()];
      for (const command of Object.keys(this.config.commandPaths ?? {}))
        paths.push(this.#jobUrl(undefined, command));
      const jobs = (await Promise.all(paths.map((path) => api(path)))).flat();
      if (!this.#current(generation)) return;
      if (!jobs.length) {
        this.resumeSavedJob();
        return;
      }
      void this.#follow(jobs.at(-1), generation);
      showToast(this.config.reconnected, "ok");
    } catch (error) {
      if (this.#current(generation) && error.status !== 401) {
        if (this.resumeSavedJob()) return;
        showToast(
          this.config.restoreError ?? "Could not restore playlist progress",
          "err",
        );
      }
    }
  }

  resumeSavedJob() {
    if (this.start.dataset.busy === "true" || !hasPassword()) return false;
    const saved = this.#savedJob();
    if (!saved) return false;
    this.#setStartBusy(true, "Reconnecting…");
    void this.#watchJob(saved.id, saved.command, this.#interrupt());
    return true;
  }

  async cancel() {
    if (!this.#job) return;
    await this.#submit(
      "cancel",
      { method: "POST" },
      this.config.stopError ?? "Could not stop playlist routine",
    );
  }

  async choose(button) {
    if (!this.#ownsChoice(button)) return;
    await this.#submit(
      this.config.matchEndpoint,
      {
        method: "POST",
        json: {
          request_id: button.dataset.requestId,
          choice: button.dataset.choice,
        },
      },
      "Could not submit Spotify match",
    );
  }

  submitChoice(button, json, errorMessage = "Could not submit release choice") {
    if (
      this.#job?.status !== "waiting" ||
      !this.output.contains(button) ||
      button.disabled
    )
      return;
    return this.#submit("choice", { method: "POST", json }, errorMessage);
  }

  cancelMatch(button) {
    if (this.#ownsChoice(button)) return this.cancel();
  }

  reset() {
    this.#pausePolling();
    this.#interrupt();
    this.#saveJob(null);
    this.#submission = null;
    this.#job = null;
    this.output.replaceChildren();
    this.output.classList.remove("show");
    delete this.output.dataset.trackMatchRequest;
    delete this.output.dataset.jobPrompt;
    this.stop.hidden = true;
    this.#setStartBusy(false);
    if (this.dryRun && this.config.lockDryRun) this.dryRun.disabled = false;
  }

  #ownsChoice(button) {
    const choice = this.#job?.track_match_pending_choice;
    return (
      choice &&
      this.#job.job_id === button.dataset.jobId &&
      choice.request_id === button.dataset.requestId
    );
  }

  #commandPath(command) {
    return this.config.commandPaths?.[command] ?? this.config.path;
  }

  #jobUrl(id, command) {
    const base = this.config.jobsPath ?? this.#commandPath(command) + "-jobs";
    return id ? `${base}/${encodeURIComponent(id)}` : base;
  }

  #setStartBusy(busy, label) {
    for (const button of this.#startButtons) {
      if ((button.dataset.busy === "true") !== busy)
        setBusy(button, busy, label);
    }
    for (const control of this.config.lockedControls || [])
      control.disabled = busy;
  }

  #interrupt() {
    this.#stopPolling();
    return ++this.#generation;
  }

  #current(generation) {
    return generation === this.#generation && hasPassword();
  }

  #follow(job, generation) {
    this.#present(job);
    return this.#watchJob(job.job_id, job.command, generation);
  }

  #checkpointKey() {
    return `spotify-manager-cockpit-job:${this.config.outputId}`;
  }

  #savedJob() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(this.#checkpointKey()));
      return typeof saved?.id === "string" &&
        (saved.command === null || typeof saved.command === "string")
        ? saved
        : null;
    } catch {
      return null;
    }
  }

  #saveJob(reference) {
    try {
      const key = this.#checkpointKey();
      if (reference) sessionStorage.setItem(key, JSON.stringify(reference));
      else sessionStorage.removeItem(key);
    } catch {
      // Reconnection in the current page works when tab storage is unavailable.
    }
  }

  #watchJob(id, command, generation) {
    this.#monitor = { id, command, generation, retryDelay: pollDelay };
    this.#saveJob({ id, command: command ?? null });
    return this.#refreshPolling();
  }

  #pausePolling() {
    const monitor = this.#monitor;
    if (!monitor) return;
    clearTimeout(monitor.timer);
    const request = monitor.request;
    monitor.request = null;
    request?.abort();
  }

  #stopPolling() {
    clearTimeout(this.#monitor?.timer);
    this.#monitor = null;
    this.#reconnectNotice?.remove();
  }

  #showReconnecting() {
    if (this.#reconnectNotice?.isConnected) return;
    const notice = document.createElement("div");
    notice.className = "analysis-state";
    notice.setAttribute("role", "status");
    notice.textContent = "Reconnecting to job progress…";
    this.output.prepend(notice);
    this.output.classList.add("show");
    this.#reconnectNotice = notice;
  }

  #refreshPolling() {
    const monitor = this.#monitor;
    if (!monitor || !this.#current(monitor.generation)) return false;
    if (document.visibilityState === "hidden" || !navigator.onLine) {
      this.#pausePolling();
      if (document.visibilityState !== "hidden") this.#showReconnecting();
      return false;
    }
    if (monitor.request) return false;
    clearTimeout(monitor.timer);
    return this.#poll(monitor);
  }

  #schedulePoll(monitor, delay) {
    monitor.timer = setTimeout(() => {
      if (this.#monitor === monitor) this.#refreshPolling();
    }, delay);
  }

  #currentPoll(monitor, request) {
    return (
      this.#monitor === monitor &&
      monitor.request === request &&
      this.#current(monitor.generation)
    );
  }

  async #poll(monitor) {
    const request = new AbortController();
    const { signal } = request;
    monitor.request = request;
    const timeout = setTimeout(() => request.abort(), pollTimeout);
    try {
      const job = await api(this.#jobUrl(monitor.id, monitor.command), {
        signal,
      });
      if (!this.#currentPoll(monitor, request)) return false;
      if (signal.aborted) throw { status: 0 };
      if (this.config.afterPoll) await this.config.afterPoll(signal);
      if (!this.#currentPoll(monitor, request)) return false;
      if (signal.aborted) throw { status: 0 };
      this.#reconnectNotice?.remove();
      this.#present(job);
      if (isAnalysisActive(job.status)) {
        monitor.retryDelay = pollDelay;
        this.#schedulePoll(monitor, pollDelay);
      } else {
        this.#stopPolling();
        this.#saveJob(null);
        this.#notifyFinished(job);
      }
      return true;
    } catch (error) {
      if (!this.#currentPoll(monitor, request)) return false;
      if (signal.aborted || retryablePollStatuses.has(error.status)) {
        this.#showReconnecting();
        this.#schedulePoll(monitor, monitor.retryDelay);
        monitor.retryDelay = Math.min(
          monitor.retryDelay * 2,
          maxPollRetryDelay,
        );
        return false;
      }
      this.#stopPolling();
      this.#saveJob(null);
      this.#showError(
        error,
        this.config.pollError ?? "Could not read playlist progress",
      );
      return false;
    } finally {
      clearTimeout(timeout);
      if (monitor.request === request) monitor.request = null;
    }
  }

  async #submit(endpoint, options, failure) {
    if (this.#submission !== null) return;
    const { job_id: id, command } = this.#job;
    const generation = this.#interrupt();
    this.#submission = generation;
    const controls = [
      this.stop,
      ...this.output.querySelectorAll(
        ".new-wine-choice :is(button, input, select, textarea)",
      ),
    ].filter((control) => !control.disabled);
    for (const control of controls) control.disabled = true;
    try {
      const job = await api(
        `${this.#jobUrl(id, command)}/${endpoint}`,
        options,
      );
      if (this.#current(generation)) await this.#follow(job, generation);
    } catch (error) {
      if (!this.#current(generation)) return;
      for (const control of controls) control.disabled = false;
      showToast(error.detail || failure, "err");
      void this.#watchJob(id, command, generation);
    } finally {
      if (this.#submission === generation) {
        this.#submission = null;
        if (this.#current(generation) && this.#job?.status === "waiting") {
          for (const control of controls) {
            if (control !== this.stop && this.output.contains(control))
              control.disabled = false;
          }
        }
      }
    }
  }

  #showError(error, message) {
    delete this.output.dataset.trackMatchRequest;
    delete this.output.dataset.jobPrompt;
    renderError(this.output, error);
    this.#setStartBusy(false);
    showToast(message, "err");
  }

  #notifyFinished(job) {
    if (this.config.onTerminal) {
      this.config.onTerminal(job);
      return;
    }
    if (job.status === "completed") showToast(this.config.finished, "ok");
    else if (job.status === "cancelled" || job.status === "paused") {
      showToast(job.detail || "Playlist routine stopped", "ok");
    } else {
      showToast("Playlist routine " + job.status, "err");
    }
  }

  #present(job) {
    this.#job = job;
    const active = isAnalysisActive(job.status);
    if (this.dryRun) {
      this.dryRun.checked = Boolean(job.dry_run);
      if (this.config.lockDryRun) this.dryRun.disabled = active;
    }
    this.stop.hidden = !active;
    this.stop.disabled = job.status === "cancelling";
    this.#setStartBusy(active, "Running…");
    if (this.config.renderProgress) {
      this.config.renderProgress(this.output, job);
      return;
    }
    if (retainMatchingPrompt(this.output, job)) return;
    renderResult(
      this.output,
      `<div class="analysis-state">${esc(job.detail || job.status)}</div>` +
        this.config.describe(job) +
        playlistSummary(job) +
        this.config.selections(job) +
        trackMatchChoice(this.config.kind, job) +
        renderLog(job.logs || []),
    );
    const log = this.output.querySelector(".analysis-log");
    log.scrollTop = log.scrollHeight;
  }
}
