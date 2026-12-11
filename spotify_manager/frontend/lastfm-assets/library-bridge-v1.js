import * as library from "./library-v1.js?v=15";
import { exportCSV } from "./tables-v1.js?v=7";

const $ = (id) => document.getElementById(id);

export class LibraryBridge {
  constructor(
    selection,
    { parameters, analytics, readPublication, context, reload, apply, refresh },
  ) {
    this.selection = selection;
    this.analytics = analytics;
    this.readPublication = readPublication;
    this.context = context;
    this.reload = reload;
    this.apply = apply;
    this.refresh = refresh;
    this.page = 1;
    this.data = null;
    this.restoreControls(parameters);
    this.bindControls();
  }

  restoreControls(parameters) {
    for (const [id, key] of [
      ["library-kind", "library_kind"],
      ["library-status", "library_status"],
    ]) {
      const select = $(id);
      const value = parameters.get(key);
      if ([...select.options].some((option) => option.value === value))
        select.value = value;
    }
    $("library-minimum").value = Math.max(
      1,
      Math.min(100000000, Number(parameters.get("library_min")) || 1),
    );
    $("library-search").value = (parameters.get("library_q") || "").slice(
      0,
      100,
    );
  }

  bindControls() {
    $("library-filters").addEventListener("submit", (event) => {
      event.preventDefault();
      this.applyFilters();
    });
    $("library-refresh").addEventListener("click", () => this.refresh());
    $("library-previous").addEventListener("click", () => this.changePage(-1));
    $("library-next").addEventListener("click", () => this.changePage(1));
  }

  clear() {
    this.data = null;
  }

  resetPage() {
    this.page = 1;
  }

  applyFilters() {
    this.resetPage();
    this.apply();
  }

  selectStatus(status) {
    $("library-status").value = status;
    this.applyFilters();
  }

  changePage(direction) {
    this.page += direction;
    this.reload();
  }

  query() {
    return {
      kind: $("library-kind").value,
      status: $("library-status").value,
      minimum_plays: $("library-minimum").value,
      q: $("library-search").value,
      page: this.page,
      limit: 25,
    };
  }

  async load(signal) {
    const filters = this.query();
    try {
      const status = await this.readPublication(signal);
      signal.throwIfAborted();
      if (!status.snapshot)
        return { unavailable: status.message, checking: status.checking };
      const result = await this.analytics(
        "library",
        { ...filters, library_snapshot: status.snapshot },
        signal,
      );
      if (status.state === "stale") result.unavailable = status.message;
      result.checking = status.checking;
      return result;
    } catch (error) {
      if (
        signal.aborted ||
        error.name === "AbortError" ||
        [401, 409].includes(error.status)
      )
        throw error;
      return {
        unavailable:
          "Collection evidence could not be loaded. Your listening history is still available. Use Check collections to retry.",
      };
    }
  }

  render(data) {
    this.data = data;
    library.render(
      data,
      data.source?.kind || $("library-kind").value,
      this.context(),
    );
  }

  syncExports() {
    const unavailable = !this.data?.items;
    $("library-export").disabled = unavailable;
    document.querySelector('[data-chart-export="library"]').disabled =
      unavailable;
  }

  get publication() {
    return this.data?.library_snapshot;
  }

  reviewContext(key) {
    const item = this.data?.items?.find((row) => row.history.key === key);
    if (!item || this.data.source.state !== "ready") return null;
    return {
      kind: this.data.options.kind,
      key,
      historySnapshot: this.selection.snapshot,
      librarySnapshot: this.publication,
      recorded: item.history,
      publishedAt: this.data.source.published_at,
    };
  }

  exportCSV() {
    const data = this.data;
    if (!data?.items) return;
    const context = this.context();
    const headers = [
      "History key",
      "Name",
      "Artist",
      "Selected plays",
      "First selected UTC milliseconds",
      "Last selected UTC milliseconds",
      "Name evidence",
      "Distinct candidates",
      "Displayed Spotify candidate URIs",
      "Reviewed Spotify URI",
      "Reviewed at (UTC)",
    ];
    exportCSV("library", headers, library.csv(data, context), {
      ...context,
      notes: library.notes(data, data.options),
    });
  }
}
