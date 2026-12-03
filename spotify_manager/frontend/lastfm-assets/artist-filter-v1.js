import { localDay } from "./selection-v1.js?v=2";
import { element, number } from "./tables-v1.js?v=7";

const searchDelay = 250;

export class ArtistFilter {
  constructor(selection, { request, choose }) {
    this.selection = selection;
    this.request = request;
    this.choose = choose;
    this.input = document.getElementById("artist-search");
    this.results = document.getElementById("artist-results");
    this.control = this.input.closest(".artist-control");
    this.timer = null;
    this.pending = null;
    this.input.addEventListener("input", () => this.schedule());
    this.control.addEventListener("keydown", (event) => this.keydown(event));
    this.control.addEventListener("focusout", (event) => {
      if (
        event.relatedTarget instanceof Node &&
        !this.control.contains(event.relatedTarget)
      )
        this.dismiss();
    });
    document.addEventListener("pointerdown", (event) => {
      if (!this.control.contains(event.target)) this.dismiss();
    });
  }

  sync(name) {
    this.dismiss();
    this.input.value = name;
  }

  dismiss() {
    clearTimeout(this.timer);
    this.timer = null;
    this.pending?.abort();
    this.pending = null;
    this.results.hidden = true;
    this.results.replaceChildren();
  }

  schedule() {
    this.dismiss();
    const search = this.input.value.trim();
    if (search.length < 2) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.load(search);
    }, searchDelay);
  }

  async load(search) {
    const { authenticated, metadata, snapshot, timezone } = this.selection;
    if (!authenticated || metadata?.first_ms == null) return;
    const controller = new AbortController();
    this.pending = controller;
    const signal = controller.signal;
    try {
      const { data } = await this.request(
        "/lastfm/analytics/rankings",
        {
          snapshot,
          from: localDay(metadata.first_ms, timezone),
          to: localDay(metadata.last_ms, timezone),
          tz: timezone,
          kind: "artist",
          q: search,
          limit: 10,
        },
        signal,
      );
      if (
        signal.aborted ||
        snapshot !== this.selection.snapshot ||
        timezone !== this.selection.timezone ||
        search !== this.input.value.trim()
      )
        return;
      this.render(data.items);
    } catch (error) {
      if (
        !signal.aborted &&
        error.status !== 401 &&
        error.name !== "AbortError"
      )
        this.results.hidden = true;
    } finally {
      if (this.pending === controller) this.pending = null;
    }
  }

  render(items) {
    const buttons = items.map((item) => {
      const button = element(
        "button",
        `${item.name} · ${number(item.plays)} plays`,
      );
      button.type = "button";
      button.addEventListener("click", (event) => {
        this.dismiss();
        this.choose(item.key, item.name);
        if (event.detail === 0) this.input.focus();
      });
      return button;
    });
    this.results.replaceChildren(
      ...(buttons.length
        ? buttons
        : [element("p", "No matching recorded artist.", "empty")]),
    );
    this.results.hidden = false;
  }

  keydown(event) {
    if (event.key === "Escape") {
      if (this.results.hidden && !this.pending && this.timer === null) return;
      event.preventDefault();
      this.dismiss();
      this.input.focus();
      return;
    }
    if (this.results.hidden || !["ArrowDown", "ArrowUp"].includes(event.key))
      return;
    const buttons = [...this.results.querySelectorAll("button")];
    if (!buttons.length) return;
    event.preventDefault();
    const current = buttons.indexOf(document.activeElement);
    const step = event.key === "ArrowDown" ? 1 : -1;
    const next =
      current === -1
        ? step === 1
          ? 0
          : buttons.length - 1
        : (current + step + buttons.length) % buttons.length;
    buttons[next].focus();
  }
}
