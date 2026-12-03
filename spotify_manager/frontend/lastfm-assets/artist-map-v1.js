import { isTemporaryLookupStatusError } from "./lookup-status-v1.js";
import * as origins from "./origins-v1.js?v=13";
import { persistSelection, selectionQuery } from "./selection-v1.js?v=2";
import { exportCSV } from "./tables-v1.js?v=7";

const $ = (id) => document.getElementById(id);
const endpoint = "/lastfm/analytics/origins";
const refreshDelay = 2000;
const retryDelay = 5000;

function isLookupActive(status) {
  return ["running", "cancelling"].includes(status.state);
}

export class ArtistMap {
  constructor(selection, { parameters, request, analytics, context, reload }) {
    this.selection = selection;
    this.request = request;
    this.analytics = analytics;
    this.context = context;
    this.reload = reload;
    this.page = 1;
    this.version = 0;
    this.timer = null;
    this.data = null;
    this.restoreControls(parameters);
    this.bindControls();
  }

  restoreControls(parameters) {
    $("origin-metric").value =
      parameters.get("origin_metric") === "artists" ? "artists" : "plays";
    $("origin-search").value = (parameters.get("origin_q") || "").slice(0, 100);
    const evidence = $("origin-evidence");
    const linkedEvidence = parameters.get("origin_evidence");
    if ([...evidence.options].some((option) => option.value === linkedEvidence))
      evidence.value = linkedEvidence;
    const country = parameters.get("origin_country");
    if (/^[A-Z]{2}$/.test(country || "")) this.setCountry(country);
  }

  bindControls() {
    $("origin-filters").addEventListener("submit", (event) => {
      event.preventDefault();
      this.applyFilter();
    });
    $("origin-metric").addEventListener("change", () => {
      if (this.data?.map_ready) origins.renderMap(this.data, this.context());
      persistSelection(this.selection);
    });
    $("origin-fetch").addEventListener("click", () =>
      this.updateLookup("refresh"),
    );
    $("origin-backfill").addEventListener("click", () =>
      this.updateLookup("backfill"),
    );
    $("origin-cancel").addEventListener("click", () =>
      this.updateLookup("cancel"),
    );
    $("origin-previous").addEventListener("click", () => this.changePage(-1));
    $("origin-next").addEventListener("click", () => this.changePage(1));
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
    this.reload();
  }

  setCountry(country) {
    const select = $("origin-country");
    if (![...select.options].some((option) => option.value === country))
      select.append(new Option(origins.countryName(country), country));
    select.value = country;
  }

  selectCountry(country) {
    this.setCountry(country);
    this.applyFilter();
  }

  changePage(direction) {
    this.page += direction;
    this.reload();
  }

  query() {
    const values = {
      evidence: $("origin-evidence").value,
      q: $("origin-search").value,
      page: this.page,
      limit: 25,
    };
    if ($("origin-country").value) values.country = $("origin-country").value;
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
        "origins",
        { ...filters, metadata_snapshot: status.metadata_snapshot },
        signal,
      );
      signal.throwIfAborted();
      return {
        ...data,
        lookup: status,
        map_ready: await origins.prepare(signal),
      };
    } catch (error) {
      if (error.status === 409 && error.conflict === "origins") {
        if (recoverMetadata) return this.load(signal, false, filters);
        return {
          unavailable:
            "Country metadata changed repeatedly. History remains available; retry this view shortly.",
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
          "Cached country metadata is unavailable. Your listening history remains available; retry this view later.",
      };
    }
  }

  render(data) {
    this.data = data;
    origins.render(data, this.context());
    if (data.lookup && isLookupActive(data.lookup)) this.schedulePoll();
  }

  syncExports() {
    document
      .querySelectorAll("#tab-origins [data-csv]")
      .forEach((button) => (button.disabled = !this.data?.items));
    document.querySelector('[data-chart-export="origins"]').disabled =
      !this.data?.items || !this.data.map_ready;
  }

  isCurrent(version) {
    return (
      this.version === version &&
      this.selection.tab === "origins" &&
      this.selection.authenticated
    );
  }

  schedulePoll(delay = refreshDelay) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.poll(), delay);
  }

  async poll() {
    const version = this.version;
    if (!this.isCurrent(version)) return;
    try {
      const status = await this.status(this.selection.controller?.signal);
      if (!this.isCurrent(version)) return;
      origins.progress(status);
      const detailOpen = $("detail").open;
      if (
        !detailOpen &&
        status.metadata_snapshot !== this.data?.metadata_snapshot
      )
        await this.reload();
      else if (isLookupActive(status) || detailOpen) this.schedulePoll();
    } catch (error) {
      if (this.isCurrent(version)) this.reportPollError(error);
    }
  }

  reportPollError(error) {
    if (isTemporaryLookupStatusError(error)) {
      $("origin-progress").textContent =
        "Country lookup progress is temporarily unavailable. Checking again…";
      this.schedulePoll(retryDelay);
    } else if (error.status !== 401 && error.name !== "AbortError") {
      $("origin-progress").textContent =
        "Country lookup progress could not be read. Reload the map to check again.";
    }
  }

  lookupParameters(action) {
    if (action === "backfill")
      return new URLSearchParams({ snapshot: this.selection.snapshot });
    if (action === "cancel") return null;
    return selectionQuery(this.selection, {
      limit: $("origin-batch-size").value,
      force: $("origin-force").checked,
    });
  }

  async updateLookup(action) {
    const version = this.version;
    try {
      const status = await this.request(
        `${endpoint}/${action}`,
        this.lookupParameters(action),
        undefined,
        "POST",
      );
      if (!this.isCurrent(version)) return;
      origins.progress(status);
      this.schedulePoll();
    } catch (error) {
      if (this.isCurrent(version) && error.status !== 401)
        $("origin-progress").textContent =
          error.message ||
          "Origin lookup could not start. Cached history remains available.";
    }
  }

  exportCountries() {
    const data = this.data;
    if (!data?.items) return;
    const headers = [
      "Reported code",
      "Reported country",
      "Selected plays",
      "Artists",
      "Share of all selected plays",
    ];
    exportCSV("origins", headers, origins.countriesCSV(data), {
      ...this.context(),
      notes: origins.notes(data),
    });
  }

  exportArtists() {
    const data = this.data;
    if (!data?.items) return;
    const headers = [
      "Artist key",
      "Artist",
      "Actual selected plays",
      "Name/country evidence",
      "Exact-name candidates found",
      "Candidate IDs and reported places",
      "Retrieved at",
    ];
    const notes = [
      ...origins.notes(data),
      ["Country filter", data.options.country || "All countries"],
      ["Evidence filter", data.options.evidence],
      ["Artist search", data.options.search],
      [
        "Export scope",
        `Current page ${data.page}; ${data.total} matching artists`,
      ],
    ];
    exportCSV("origin-artists", headers, origins.artistsCSV(data), {
      ...this.context(),
      notes,
    });
  }
}
