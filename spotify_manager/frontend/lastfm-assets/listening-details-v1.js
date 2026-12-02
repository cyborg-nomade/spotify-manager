import * as charts from "./charts-v1.js?v=12";
import {
  formatMapPeriod,
  localDay,
  persistSelection,
} from "./selection-v1.js?v=2";
import {
  element,
  exportCSV,
  number,
  rankingTable,
  recordsTable,
} from "./tables-v1.js?v=7";

const $ = (id) => document.getElementById(id);
const recordColumns = [
  "Recorded UTC",
  "Track",
  "Artist",
  "Album",
  "Source row ordinal",
];

export class ListeningDetails {
  constructor(selection, { read, context, filterArtist }) {
    this.selection = selection;
    this.read = read;
    this.context = context;
    this.filterArtist = filterArtist;
    this.dialog = $("detail");
    this.previous = $("records-previous");
    this.next = $("records-next");
    this.exportButton = this.dialog.querySelector('[data-csv="records"]');
    this.status = $("detail-loading");
    this.controller = null;
    this.scope = null;
    this.records = null;

    $("close-detail").addEventListener("click", () => this.close());
    $("all-records").addEventListener("click", () => this.openRecords());
    this.dialog.addEventListener("close", () => {
      if (!this.dialog.open) this.clearSelection();
    });
    this.previous.addEventListener("click", () => this.changePage(-1));
    this.next.addEventListener("click", () => this.changePage(1));
    this.exportButton.addEventListener("click", () => this.exportPage());
  }

  close() {
    if (!this.dialog.open) return;
    this.dialog.close();
    this.clearSelection();
  }

  cancelRead() {
    if (!this.controller) return;
    const pending = this.controller;
    this.controller = null;
    pending.abort();
    this.status.textContent = "";
    this.updateControls();
  }

  invalidate() {
    this.cancelRead();
    this.records = null;
    this.updateControls();
  }

  refreshSelection() {
    const selected = this.selection.selected;
    if (selected) return this.openEntity(selected.kind, selected.key);
    if (this.dialog.open) return this.openRecords(this.scope);
  }

  clearSelection() {
    this.cancelRead();
    this.scope = null;
    this.records = null;
    this.resetContents();
    if (!this.selection.selected) return;
    this.selection.selected = null;
    persistSelection(this.selection);
  }

  resetContents() {
    $("detail-facts").replaceChildren();
    $("records-table").replaceChildren();
    $("related-table").replaceChildren();
    $("records-page").textContent = "";
    $("detail-chart").hidden = true;
    $("detail-related").hidden = true;
    this.status.textContent = "";
    this.updateControls();
  }

  beginRead(message) {
    this.cancelRead();
    this.controller = new AbortController();
    this.status.textContent = message;
    this.updateControls();
    return this.controller;
  }

  isCurrent(controller) {
    return this.dialog.open && this.controller === controller;
  }

  reportError(error, controller) {
    if (!this.isCurrent(controller) || error.name === "AbortError") return;
    if (error.status !== 401) this.status.textContent = error.message;
  }

  finishRead(controller) {
    if (!this.isCurrent(controller)) return;
    this.controller = null;
    this.updateControls();
  }

  async openEntity(kind, key) {
    if (
      !["artist", "album", "track"].includes(kind) ||
      !/^[a-f0-9]{64}$/.test(key || "")
    )
      return;
    this.selection.selected = { kind, key };
    this.scope = null;
    this.records = null;
    persistSelection(this.selection);
    this.resetContents();
    $("detail-title").textContent = "Loading listening history…";
    $("detail-kind").textContent = `${kind.toUpperCase()} / RECORDED HISTORY`;
    $("detail-description").textContent = "";
    if (!this.dialog.open) this.dialog.showModal();
    const controller = this.beginRead("Reading the selected history…");
    try {
      const data = await this.read(
        `entities/${kind}/${key}`,
        {},
        controller.signal,
      );
      if (!this.isCurrent(controller)) return;
      this.renderEntity(data, kind, key);
      this.renderPage(data.records);
    } catch (error) {
      this.reportError(error, controller);
    } finally {
      this.finishRead(controller);
    }
  }

  renderEntity(data, kind, key) {
    const { from, to } = this.selection;
    $("detail-title").textContent = data.lifetime.name;
    $("detail-description").textContent =
      `${kind === "artist" ? "" : data.lifetime.artist + " · "}Lifetime means all available history through ${to}. Selected counts use ${from} → ${to}.`;
    this.renderFacts(data);
    if (kind === "artist")
      this.renderArtistFilterButton(data.lifetime.name, key);
    $("detail-chart").hidden = false;
    charts.detail(data.activity, this.context());
    $("detail-related").hidden = kind === "track";
    rankingTable("related-table", data.related, "track");
  }

  renderFacts(data) {
    const timezone = this.selection.timezone;
    const facts = [
      [number(data.lifetime.plays), "Lifetime recorded plays"],
      [number(data.overview.counts.scrobbles), "Plays in selection"],
      [localDay(data.lifetime.first_ms, timezone), "First recorded"],
      [localDay(data.lifetime.last_ms, timezone), "Last recorded"],
    ];
    for (const [value, label] of facts) {
      const item = element("div");
      item.append(element("strong", value), element("span", label));
      $("detail-facts").append(item);
    }
  }

  renderArtistFilterButton(name, key) {
    const button = element(
      "button",
      "Filter all views to this artist",
      "small-button",
    );
    button.addEventListener("click", () => {
      this.close();
      this.filterArtist(key, name);
    });
    $("detail-facts").append(button);
  }

  openRecords(scope = null) {
    this.selection.selected = null;
    this.scope = scope;
    this.records = null;
    persistSelection(this.selection);
    this.resetContents();
    const { from, to, timezone } = this.selection;
    $("detail-title").textContent = "Recorded plays";
    $("detail-kind").textContent = scope ? "SCROBBLE MAP" : "YOUR SELECTION";
    $("detail-description").textContent = scope
      ? `${formatMapPeriod({ start: scope.from, end: scope.to })} · ${String(scope.hour).padStart(2, "0")}:00 local hour · ${timezone}`
      : `${from} → ${to} · ${timezone}`;
    if (!this.dialog.open) this.dialog.showModal();
    return this.readPage(1);
  }

  async readPage(page) {
    const controller = this.beginRead("Loading recorded plays…");
    const selected = this.selection.selected;
    const query = {
      ...this.scope,
      ...selected,
      page,
      limit: selected ? 25 : 50,
    };
    try {
      const data = await this.read("scrobbles", query, controller.signal);
      if (this.isCurrent(controller)) this.renderPage(data);
    } catch (error) {
      this.reportError(error, controller);
    } finally {
      this.finishRead(controller);
    }
  }

  get lastPage() {
    if (!this.records) return 1;
    return Math.max(1, Math.ceil(this.records.total / this.records.limit));
  }

  changePage(direction) {
    if (this.controller || !this.records || !this.dialog.open) return;
    const page = this.records.page + direction;
    if (page >= 1 && page <= this.lastPage) this.readPage(page);
  }

  renderPage(data) {
    this.records = data;
    recordsTable(data, this.selection.timezone);
    $("records-page").textContent =
      `Page ${number(data.page)} of ${number(this.lastPage)} · ${number(data.total)} results`;
    this.status.textContent = "";
  }

  updateControls() {
    this.previous.disabled = !this.records || this.records.page <= 1;
    this.next.disabled = !this.records || this.records.page >= this.lastPage;
    const busy = Boolean(this.controller);
    for (const button of [this.previous, this.next]) {
      if (busy) button.setAttribute("aria-disabled", "true");
      else button.removeAttribute("aria-disabled");
    }
    this.exportButton.disabled = busy || !this.records;
  }

  exportPage() {
    if (this.controller || !this.records || !this.dialog.open) return;
    const rows = this.records.items.map((item) => [
      new Date(item.timestamp_ms).toISOString(),
      item.track,
      item.artist,
      item.album,
      item.ordinal,
    ]);
    exportCSV("records", recordColumns, rows, {
      ...this.context(),
      ...this.scope,
    });
  }
}
