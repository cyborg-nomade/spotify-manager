import { persistSelection, selectionQuery } from "./selection-v1.js?v=2";
import * as sessions from "./sessions-v1.js?v=12";

const $ = (id) => document.getElementById(id);

function boundedInteger(value, minimum, maximum, fallback) {
  const number = Number(value);
  return Number.isInteger(number) && number >= minimum && number <= maximum
    ? number
    : fallback;
}

export class ListeningSessions {
  constructor(selection, { parameters, read, context, reload }) {
    this.selection = selection;
    this.read = read;
    this.context = context;
    this.reload = reload;
    this.groupPage = 1;
    this.recordPage = 1;
    this.recordContext = null;
    this.recordRead = null;
    this.listLoading = false;
    this.data = null;
    this.detail = null;
    this.previous = $("session-record-previous");
    this.next = $("session-record-next");
    this.recordStatus = $("session-record-status");
    this.recordTable = $("session-records-table");
    this.exportButtons = document.querySelectorAll("[data-session-export]");
    this.restoreControls(parameters);
    this.bindControls();
  }

  restoreControls(parameters) {
    $("session-gap").value = boundedInteger(
      parameters.get("session_gap"),
      1,
      240,
      30,
    );
    $("session-minimum").value = boundedInteger(
      parameters.get("session_min"),
      1,
      100000000,
      1,
    );
    $("session-order").value =
      parameters.get("session_order") === "plays" ? "plays" : "recent";
  }

  bindControls() {
    $("session-filters").addEventListener("submit", (event) => {
      event.preventDefault();
      this.closeRecords();
      this.changeGroupPage(1);
    });
    $("session-order").addEventListener("change", () => {
      if ($("session-filters").reportValidity()) this.changeGroupPage(1);
    });
    $("session-previous").addEventListener("click", () =>
      this.changeGroupPage(this.groupPage - 1),
    );
    $("session-next").addEventListener("click", () =>
      this.changeGroupPage(this.groupPage + 1),
    );
    this.previous.addEventListener("click", () => this.changeRecordPage(-1));
    this.next.addEventListener("click", () => this.changeRecordPage(1));
    $("session-close").addEventListener("click", () => this.closeRecords());
    $("sessions-table").addEventListener("click", (event) => {
      const start = event.target.closest("[data-session]")?.dataset.session;
      if (start) this.openRecords(start);
    });
    $("tab-sessions").addEventListener("click", (event) => {
      const kind = event.target.closest("[data-session-export]")?.dataset
        .sessionExport;
      if (kind) this.export(kind);
    });
  }

  clear() {
    this.cancelRecordRead();
    this.data = null;
    this.detail = null;
    sessions.reset();
    $("session-record-page").textContent = "";
    this.updateControls();
  }

  cancelRecordRead() {
    const pending = this.recordRead;
    this.recordRead = null;
    pending?.abort();
  }

  prepareSelection() {
    const signature = JSON.stringify(
      selectionQuery(this.selection, { gap_minutes: $("session-gap").value }),
    );
    if (this.recordContext && this.recordContext !== signature) {
      this.selection.selectedSession = null;
      this.groupPage = 1;
      this.recordPage = 1;
    }
    this.recordContext = signature;
  }

  changeGroupPage(page) {
    this.groupPage = page;
    this.reload();
  }

  load() {
    return this.read("sessions", {
      gap_minutes: $("session-gap").value,
      minimum_plays: $("session-minimum").value,
      order: $("session-order").value,
      page: this.groupPage,
      limit: 25,
    });
  }

  render(data) {
    this.data = data;
    sessions.render(data, this.context());
    this.updateControls();
  }

  setLoading(value) {
    this.listLoading = value;
    this.updateControls();
  }

  clearRecords() {
    this.cancelRecordRead();
    this.detail = null;
    $("session-detail").hidden = true;
    this.recordTable.replaceChildren();
    this.recordStatus.textContent = "";
    $("session-record-page").textContent = "";
    this.updateControls();
  }

  closeRecords() {
    this.selection.selectedSession = null;
    this.clearRecords();
    persistSelection(this.selection);
  }

  openRecords(start) {
    this.clearRecords();
    this.selection.selectedSession = start;
    this.recordPage = 1;
    return this.loadRecords(1, true);
  }

  restoreRecords() {
    return this.loadRecords(this.recordPage);
  }

  changeRecordPage(direction) {
    if (this.listLoading || this.recordRead || !this.detail) return;
    const { page, limit, total } = this.detail.records;
    const next = page + direction;
    if (next >= 1 && (next - 1) * limit < total) this.loadRecords(next);
  }

  async loadRecords(page, scroll = false) {
    const { selectedSession, authenticated, tab } = this.selection;
    if (selectedSession === null || !authenticated || tab !== "sessions")
      return;
    this.cancelRecordRead();
    const controller = new AbortController();
    this.recordRead = controller;
    $("session-detail").hidden = false;
    this.recordStatus.textContent = "Loading recorded session rows…";
    this.updateControls();
    persistSelection(this.selection);

    try {
      const data = await this.read(
        `sessions/${selectedSession}/records`,
        { gap_minutes: $("session-gap").value, page, limit: 50 },
        controller.signal,
      );
      if (this.recordRead !== controller) return;
      this.detail = data;
      this.recordPage = data.records.page;
      sessions.renderRecords(data, this.context());
      if (scroll) $("session-detail").scrollIntoView({ block: "start" });
    } catch (error) {
      if (this.recordRead === controller && error.status !== 401)
        this.showRecordError(error);
    } finally {
      if (this.recordRead === controller) {
        this.recordRead = null;
        this.updateControls();
      }
    }
  }

  showRecordError(error) {
    if (this.detail) {
      this.recordStatus.textContent =
        "That page could not be loaded. The current records are still available. Retry the same page.";
    } else {
      this.recordStatus.textContent =
        error.status === 404
          ? "This session is absent from the selected records and gap. Choose a session from the list."
          : "Session records are unavailable. Choose the session again to retry.";
    }
  }

  updateControls() {
    const records = this.detail?.records;
    const waiting = Boolean(this.recordRead);
    this.previous.disabled = !records || records.page <= 1;
    this.next.disabled =
      !records || records.page * records.limit >= records.total;
    for (const button of [this.previous, this.next]) {
      if (waiting) button.setAttribute("aria-disabled", "true");
      else button.removeAttribute("aria-disabled");
    }
    this.recordTable.setAttribute("aria-busy", String(waiting));
    for (const button of this.exportButtons) {
      button.disabled =
        this.listLoading ||
        !this.data ||
        (button.dataset.sessionExport === "records" && (waiting || !records));
    }
  }

  async export(kind) {
    if (!this.data || this.listLoading) return;
    const context = this.context();
    if (kind !== "starts" && kind !== "sizes") {
      if (kind !== "records" || (this.detail && !this.recordRead))
        sessions.csv(kind, this.data, context, this.detail);
      return;
    }
    try {
      await sessions.png(kind, this.data, context);
    } catch {
      $("session-coverage").textContent =
        "The chart image could not be exported. Retry or export its complete data CSV.";
    }
  }
}
