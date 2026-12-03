import { recordedTime } from "./tables-v1.js?v=7";

const $ = (id) => document.getElementById(id);
const checkInterval = 60000;
const publicationDelay = 2000;

export function archiveMessage(message, warning = false) {
  $("status").textContent = message;
  $("status").classList.toggle("warning", warning);
}

export class ArchiveStatus {
  constructor(selection, { request, applyPreset, reload }) {
    this.selection = selection;
    this.request = request;
    this.applyPreset = applyPreset;
    this.reload = reload;
    this.initialized = false;
    this.controller = null;
    this.timer = null;
    this.reloadAfterCheck = false;
    const checkVisible = () => {
      if (!document.hidden) this.check();
    };
    setInterval(checkVisible, checkInterval);
    document.addEventListener("visibilitychange", checkVisible);
    window.addEventListener("online", checkVisible);
  }

  stop() {
    this.cancelRead();
    this.reloadAfterCheck = false;
  }

  cancelRead() {
    clearTimeout(this.timer);
    this.timer = null;
    this.controller?.abort();
    this.controller = null;
  }

  read(signal, force = false) {
    return this.request(
      "/lastfm/analytics/status",
      force ? { refresh: "true" } : null,
      signal,
    );
  }

  async check(force = false) {
    if (!this.selection.authenticated || (this.controller && !force)) return;
    this.cancelRead();
    if (force) this.reloadAfterCheck = true;
    const controller = new AbortController();
    this.controller = controller;
    const signal = controller.signal;
    let checking = false;
    try {
      const status = await this.read(signal, force);
      if (signal.aborted) return;
      checking = status.checking || status.state === "building";
      await this.applyStatus(status, checking);
    } catch (error) {
      if (!signal.aborted && error.status !== 401) {
        archiveMessage(
          "The stored history service is unavailable. Your last loaded view remains visible; retry to reconnect.",
          true,
        );
        $("retry").hidden = false;
      }
    } finally {
      if (this.controller === controller) {
        this.controller = null;
        if (checking && !document.hidden)
          this.timer = setTimeout(() => this.check(), publicationDelay);
      }
    }
  }

  async applyStatus(status, checking) {
    $("retry").hidden = false;
    $("sync-link").hidden = !["missing", "stale", "error"].includes(
      status.state,
    );
    const refresh =
      this.reloadAfterCheck && !checking && status.state === "ready";
    if (!checking) this.reloadAfterCheck = false;
    if (!status.metadata) {
      archiveMessage(
        status.message,
        ["error", "missing"].includes(status.state),
      );
      return;
    }
    const changed = this.selection.snapshot !== status.metadata.snapshot;
    this.selection.metadata = status.metadata;
    this.selection.snapshot = status.metadata.snapshot;
    $("workspace").hidden = false;
    if (changed && this.initialized && this.selection.preset)
      this.applyPreset(this.selection.preset);
    this.showFreshness(status);
    if (changed || !this.initialized || refresh) {
      this.initialized = true;
      this.reloadAfterCheck = false;
      await this.reload();
    }
  }

  showFreshness(status) {
    if (status.state === "stale") {
      archiveMessage(status.message, true);
      return;
    }
    const last = status.metadata.last_ms;
    if (last == null) {
      archiveMessage(
        "This publication contains no scrobbles. Sync Last.fm history to add recorded plays.",
      );
      return;
    }
    const age = Math.floor((Date.now() - last) / 86400000);
    const through = recordedTime(last, this.selection.timezone);
    archiveMessage(
      age > 2
        ? `History ends ${through} · ${age} days ago. Sync history to include newer plays.`
        : `History through ${through}. All views use one complete published snapshot.`,
      age > 2,
    );
  }
}
