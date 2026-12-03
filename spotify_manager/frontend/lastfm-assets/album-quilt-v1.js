import { isTemporaryLookupStatusError } from "./lookup-status-v1.js";
import * as quilt from "./quilt-v1.js?v=10";
import { persistSelection, selectionQuery } from "./selection-v1.js?v=2";

const $ = (id) => document.getElementById(id);
const endpoint = "/lastfm/analytics/quilt";
const refreshDelay = 2000;
const retryDelay = 5000;

function isLookupActive(status) {
  return ["running", "cancelling"].includes(status.state);
}

function isExpiredArtwork(error) {
  return error.status === 409 && error.conflict === "covers";
}

export class AlbumQuilt {
  constructor(selection, { parameters, request, analytics, context, reload }) {
    this.selection = selection;
    this.request = request;
    this.analytics = analytics;
    this.context = context;
    this.reload = reload;
    this.version = 0;
    this.timer = null;
    this.autoPending = false;
    this.data = null;
    this.exportingPNG = false;
    this.restoreControls(parameters);
    this.bindControls();
  }

  restoreControls(parameters) {
    const size = parameters.get("quilt_size");
    $("quilt-size").value = ["9", "16", "25", "49"].includes(size)
      ? size
      : "16";
    $("quilt-search").value = (parameters.get("quilt_q") || "").slice(0, 100);
    $("quilt-labels").checked = parameters.get("quilt_labels") !== "false";
  }

  bindControls() {
    $("quilt-filters").addEventListener("submit", (event) => {
      event.preventDefault();
      this.reload();
    });
    $("quilt-size").addEventListener("change", () => this.reload());
    $("quilt-labels").addEventListener("change", () => {
      quilt.labels();
      persistSelection(this.selection);
    });
    $("quilt-fetch").addEventListener("click", () =>
      this.updateLookup("refresh"),
    );
    $("quilt-cancel").addEventListener("click", () =>
      this.updateLookup("cancel"),
    );
    $("quilt-retry").addEventListener("click", () => this.reload());
    $("quilt-csv").addEventListener("click", () => this.exportCSV());
    $("quilt-png").addEventListener("click", () => this.exportPNG());
  }

  clear() {
    this.version++;
    clearTimeout(this.timer);
    this.timer = null;
    this.autoPending = false;
    this.data = null;
    this.exportingPNG = false;
    quilt.reset();
  }

  isCurrent(version) {
    return (
      this.version === version &&
      this.selection.tab === "quilt" &&
      this.selection.authenticated
    );
  }

  status(signal) {
    return this.request(`${endpoint}/status`, null, signal);
  }

  async load(
    signal,
    recoverMetadata = true,
    filters = {
      size: $("quilt-size").value,
      q: $("quilt-search").value,
    },
  ) {
    try {
      const status = await this.status(signal);
      signal.throwIfAborted();
      return await this.readArtwork(status, signal, filters);
    } catch (error) {
      if (isExpiredArtwork(error)) {
        if (recoverMetadata) return this.load(signal, false, filters);
        return {
          unavailable:
            "Cover metadata changed repeatedly. Your listening history remains available; reload the quilt shortly.",
        };
      }
      if (
        signal.aborted ||
        error.name === "AbortError" ||
        [401, 409].includes(error.status)
      )
        throw error;
      return {
        unavailable:
          "Cached cover metadata is unavailable. Your listening history remains available; retry this view later.",
      };
    }
  }

  async readArtwork(status, signal, filters) {
    const data = await this.analytics(
      "quilt",
      { ...filters, metadata_snapshot: status.metadata_snapshot },
      signal,
    );
    signal.throwIfAborted();
    return { ...data, lookup: status };
  }

  render(data, signal) {
    this.renderArtwork(data, signal);
    this.autoPending = Boolean(data.lookup?.cache_available);
    if (!data.lookup) return;
    if (isLookupActive(data.lookup)) this.schedulePoll();
    else if (this.autoPending) void this.prefetch(signal);
  }

  renderArtwork(data, signal) {
    this.data = data;
    quilt.render(data, this.context(), this.selection.password, signal);
  }

  appliedFilters() {
    const { size, search } = this.data.options;
    return { size, q: search };
  }

  schedulePoll(delay = refreshDelay) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.poll(), delay);
  }

  async prefetch(signal) {
    this.autoPending = false;
    if (!this.data?.items?.some((item) => !item.artwork)) return;
    const version = this.version;
    $("quilt-fetch").disabled = true;
    try {
      const status = await this.request(
        `${endpoint}/prefetch`,
        selectionQuery(this.selection, this.appliedFilters()),
        signal,
        "POST",
      );
      if (!this.isCurrent(version) || signal.aborted) return;
      quilt.progress(status);
      if (
        isLookupActive(status) ||
        status.metadata_snapshot !== this.data.metadata_snapshot
      )
        this.schedulePoll();
    } catch (error) {
      if (!this.isCurrent(version) || signal.aborted || error.status === 401)
        return;
      quilt.progress(this.data.lookup);
      $("quilt-progress").textContent =
        "Last.fm could not start automatically. Use Fetch public album covers to try again.";
    }
  }

  async poll() {
    const version = this.version;
    if (!this.isCurrent(version)) return;
    const signal = this.selection.controller.signal;
    try {
      const status = await this.status(signal);
      if (!this.isCurrent(version) || signal.aborted) return;
      quilt.progress(status);
      const detailOpen = $("detail").open;
      if (
        !detailOpen &&
        this.data?.items &&
        status.metadata_snapshot !== this.data.metadata_snapshot
      ) {
        const data = await this.readArtwork(
          status,
          signal,
          this.appliedFilters(),
        );
        if (!this.isCurrent(version)) return;
        this.renderArtwork(data, signal);
      }
      if (isLookupActive(status) || $("detail").open) this.schedulePoll();
      else if (this.autoPending) await this.prefetch(signal);
    } catch (error) {
      if (this.isCurrent(version) && !signal.aborted)
        this.reportPollError(error);
    }
  }

  reportPollError(error) {
    if (isExpiredArtwork(error)) {
      this.schedulePoll();
    } else if (isTemporaryLookupStatusError(error)) {
      $("quilt-progress").textContent =
        "Cover lookup progress is temporarily unavailable. Checking again…";
      this.schedulePoll(retryDelay);
    } else if (error.status !== 401 && error.name !== "AbortError") {
      $("quilt-progress").textContent =
        "Cover lookup progress could not be read. Reload the quilt to check again.";
    }
  }

  async updateLookup(action) {
    if (!this.data?.items) return;
    const version = this.version;
    const parameters =
      action === "cancel"
        ? null
        : selectionQuery(this.selection, {
            ...this.appliedFilters(),
            limit: $("quilt-batch-size").value,
            force: $("quilt-force").checked,
          });
    try {
      const status = await this.request(
        `${endpoint}/${action}`,
        parameters,
        undefined,
        "POST",
      );
      if (!this.isCurrent(version)) return;
      quilt.progress(status);
      this.schedulePoll();
    } catch (error) {
      if (this.isCurrent(version) && error.status !== 401)
        $("quilt-progress").textContent =
          error.message ||
          "Cover lookup could not start. Cached artwork remains available.";
    }
  }

  syncExports() {
    $("quilt-png").disabled = this.exportingPNG || !this.data?.items?.length;
    $("quilt-csv").disabled = !this.data?.items;
  }

  exportCSV() {
    if (this.data?.items) quilt.csv(this.data, this.context());
  }

  async exportPNG() {
    if (this.exportingPNG || !this.data?.items?.length) return;
    const version = this.version;
    this.exportingPNG = true;
    this.syncExports();
    try {
      await quilt.png(this.data, this.context());
    } catch {
      if (this.isCurrent(version))
        $("quilt-images").textContent =
          "The image export could not finish. Retry or export the complete quilt CSV.";
    } finally {
      if (this.isCurrent(version)) {
        this.exportingPNG = false;
        this.syncExports();
      }
    }
  }
}
