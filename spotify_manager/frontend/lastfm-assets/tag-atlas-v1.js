import { persistSelection, selectionQuery } from "./selection-v1.js?v=2";
import { exportCSV } from "./tables-v1.js?v=7";
import * as tags from "./tags-v1.js?v=13";

const $ = (id) => document.getElementById(id);
const endpoint = "/lastfm/analytics/tags";
const refreshDelay = 2000;

function isLookupActive(status) {
  return ["running", "cancelling"].includes(status.state);
}

export class TagAtlas {
  constructor(
    selection,
    { parameters, request, analytics, context, reload, filter },
  ) {
    this.selection = selection;
    this.request = request;
    this.analytics = analytics;
    this.context = context;
    this.reload = reload;
    this.filter = filter;
    this.page = 1;
    this.version = 0;
    this.timer = null;
    this.data = null;
    this.restoreControls(parameters);
    this.bindControls();
  }

  restoreControls(parameters) {
    $("tag-per-artist").value =
      parameters.get("tags_per_artist") === "1" ? "1" : "3";
    $("tag-display").value =
      parameters.get("tag_display") === "share" ? "share" : "count";
    $("tag-search").value = (parameters.get("tag_q") || "").slice(0, 100);
    const tag = parameters.get("tag");
    if (/^(unknown|other|[0-9a-f]{64})$/.test(tag || "")) {
      $("tag-filter").append(new Option("Selected evidence tag", tag));
      $("tag-filter").value = tag;
    }
  }

  bindControls() {
    $("tag-filters").addEventListener("submit", (event) => {
      event.preventDefault();
      this.applyFilter();
    });
    $("tag-display").addEventListener("change", () => {
      if (this.data?.items) tags.renderChart(this.data, this.context());
      persistSelection(this.selection);
    });
    $("tag-fetch").addEventListener("click", () =>
      this.updateLookup("refresh"),
    );
    $("tag-cancel").addEventListener("click", () =>
      this.updateLookup("cancel"),
    );
    $("tag-previous").addEventListener("click", () => this.changePage(-1));
    $("tag-next").addEventListener("click", () => this.changePage(1));
  }

  clear() {
    clearTimeout(this.timer);
    this.timer = null;
    this.version++;
    this.data = null;
  }

  resetPage() {
    this.page = 1;
  }

  applyFilter() {
    this.resetPage();
    this.filter();
  }

  selectTag(tag) {
    $("tag-filter").value = tag;
    this.applyFilter();
  }

  changePage(direction) {
    this.page += direction;
    this.reload();
  }

  query() {
    const values = {
      per_artist: $("tag-per-artist").value,
      q: $("tag-search").value,
      page: this.page,
      limit: 25,
    };
    if ($("tag-filter").value) values.tag = $("tag-filter").value;
    return values;
  }

  status(signal) {
    return this.request(`${endpoint}/status`, null, signal);
  }

  async load(signal, recoverMetadata = true, filters = this.query()) {
    try {
      const status = await this.status(signal);
      signal.throwIfAborted();
      const data = await this.analytics(
        "tags",
        { ...filters, metadata_snapshot: status.metadata_snapshot },
        signal,
      );
      return { ...data, lookup: status };
    } catch (error) {
      if (error.status === 409 && error.conflict === "tags") {
        if (recoverMetadata) return this.load(signal, false, filters);
        return {
          unavailable:
            "Tag metadata changed repeatedly. History remains available; retry this view shortly.",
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
          "Cached tag metadata is unavailable. Your listening history remains available; retry this view later.",
      };
    }
  }

  render(data) {
    this.data = data;
    tags.render(data, this.context());
    if (data.lookup && isLookupActive(data.lookup)) this.schedulePoll();
  }

  syncExports() {
    document
      .querySelectorAll("#tab-tags [data-csv], #tab-tags [data-chart-export]")
      .forEach((button) => (button.disabled = !this.data?.items));
  }

  isCurrent(version) {
    return (
      this.version === version &&
      this.selection.tab === "tags" &&
      this.selection.authenticated
    );
  }

  schedulePoll() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.poll(), refreshDelay);
  }

  async poll() {
    const version = this.version;
    if (!this.isCurrent(version)) return;
    try {
      const status = await this.status(this.selection.controller?.signal);
      if (!this.isCurrent(version)) return;
      tags.progress(status);
      if (isLookupActive(status) || $("detail").open) this.schedulePoll();
      else if (status.metadata_snapshot !== this.data?.metadata_snapshot)
        await this.reload();
    } catch (error) {
      if (
        this.isCurrent(version) &&
        error.status !== 401 &&
        error.name !== "AbortError"
      )
        $("tag-progress").textContent =
          "Lookup progress is unavailable. Cached history remains visible; retry later.";
    }
  }

  async updateLookup(action) {
    const version = this.version;
    const parameters =
      action === "cancel"
        ? null
        : selectionQuery(this.selection, {
            limit: $("tag-batch-size").value,
            force: $("tag-force").checked,
          });
    try {
      const status = await this.request(
        `${endpoint}/${action}`,
        parameters,
        undefined,
        "POST",
      );
      if (!this.isCurrent(version)) return;
      tags.progress(status);
      this.schedulePoll();
    } catch (error) {
      if (this.isCurrent(version) && error.status !== 401)
        $("tag-progress").textContent =
          error.message ||
          "Tag lookup could not start. Cached history remains available.";
    }
  }

  exportAllocation() {
    const data = this.data;
    if (!data?.items) return;
    const headers = ["Month", ...data.series.map((series) => series.name)];
    exportCSV("tags", headers, tags.evolutionCSV(data), {
      ...this.context(),
      notes: tags.notes(data),
    });
  }

  exportArtists() {
    const data = this.data;
    if (!data?.items) return;
    const headers = [
      "Artist key",
      "Artist",
      "Actual selected plays",
      "Metadata coverage",
      "Ranked current community tags",
      "Retrieved at",
      "Source URL",
    ];
    const notes = [
      ...tags.notes(data),
      ["Evidence filter", data.options.tag || "All artists"],
      ["Artist search", data.options.search],
      [
        "Export scope",
        `Current page ${data.page}; ${data.total} matching artists`,
      ],
    ];
    exportCSV("tag-artists", headers, tags.artistsCSV(data), {
      ...this.context(),
      notes,
    });
  }
}
