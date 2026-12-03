import * as library from "./library-v1.js?v=15";
import { selectionQuery } from "./selection-v1.js?v=2";
import { recordedTime } from "./tables-v1.js?v=7";

const $ = (id) => document.getElementById(id);

export class LibraryReview {
  constructor(selection, { request, currentPublication, matchChanged }) {
    this.selection = selection;
    this.request = request;
    this.currentPublication = currentPublication;
    this.matchChanged = matchChanged;
    this.scope = null;
    this.bindControls();
  }

  bindControls() {
    $("library-review-search-form").addEventListener("submit", (event) => {
      event.preventDefault();
      this.load(1, $("library-review-search").value.trim());
    });
    $("library-review-exact").addEventListener("click", () => {
      $("library-review-search").value = "";
      this.load(1, "");
    });
    $("library-review-previous").addEventListener("click", () =>
      this.changePage(-1),
    );
    $("library-review-next").addEventListener("click", () =>
      this.changePage(1),
    );
    $("library-review-remove").addEventListener("click", () =>
      this.update(null),
    );
    $("library-review-close").addEventListener("click", () => this.close());
    const dialog = $("library-review");
    dialog.addEventListener("close", () => {
      if (!dialog.open) this.close();
    });
    dialog.addEventListener("click", (event) => {
      if (!(event.target instanceof Element)) return;
      const uri = event.target.closest("button")?.dataset.libraryConfirmUri;
      if (uri) this.update(uri);
    });
  }

  get isOpen() {
    return Boolean(this.scope);
  }

  open(context) {
    const { recorded, publishedAt } = context;
    const review = library.reviewFor(context.kind, context.key);
    const search = review?.uri || context.initialSearch || "";
    const scope = {
      ...context,
      timezone: this.selection.timezone,
      search,
      data: null,
      controller: null,
      reading: false,
      confirming: null,
    };
    this.scope = scope;
    $("library-review-history").textContent =
      `Recorded as ${recorded.name}${recorded.artist ? ` · ${recorded.artist}` : ""}`;
    $("library-review-source").textContent = publishedAt
      ? `Spotify collection published ${recordedTime(Date.parse(publishedAt), scope.timezone)}.`
      : "";
    $("library-review-unsaved").hidden = !scope.revisit;
    if (scope.revisit) {
      const term = encodeURIComponent(`${recorded.artist} ${recorded.name}`);
      $("library-review-spotify-search").href =
        "https://open.spotify.com/search/" + term;
    }
    $("library-review-search").value = search;
    library.reviewStatus(scope, review);
    $("library-review").showModal();
    this.load(1, search);
  }

  close() {
    const dialog = $("library-review");
    if (!this.scope && !dialog.open) return;
    this.scope?.controller?.abort();
    this.scope = null;
    if (dialog.open) dialog.close();
    for (const id of [
      "library-review-history",
      "library-review-source",
      "library-review-table",
      "library-review-status",
      "library-review-saved",
    ])
      $(id).replaceChildren();
    this.setReading(false);
    $("library-review-search").value = "";
    $("library-review-remove").hidden = true;
    $("library-review-unsaved").hidden = true;
    $("library-review-spotify-search").removeAttribute("href");
  }

  changePage(direction) {
    const scope = this.scope;
    if (scope?.data && !scope.reading)
      this.load(scope.data.page + direction, scope.search);
  }

  setReading(reading) {
    const table = $("library-review-table");
    table.inert = reading;
    table.setAttribute("aria-busy", String(reading));
    const data = this.scope?.data;
    $("library-review-previous").disabled = reading || !data || data.page <= 1;
    $("library-review-next").disabled =
      reading || !data || data.page * data.limit >= data.total;
  }

  isCurrent(scope, signal) {
    return scope === this.scope && !signal.aborted;
  }

  async readCandidates(scope, search, page, signal) {
    const params = selectionQuery(this.selection, {
      ...scope.revisit?.params,
      snapshot: scope.historySnapshot,
      library_snapshot: scope.librarySnapshot,
      kind: scope.kind,
      key: scope.key,
      q: search,
      page,
    });
    const { data, snapshot } = await this.request(
      "/lastfm/analytics/library/candidates",
      params,
      signal,
    );
    if (
      snapshot !== scope.historySnapshot ||
      data.library_snapshot !== scope.librarySnapshot ||
      data.history.key !== scope.key
    )
      throw new Error(
        "The review source changed. Check publications and try again.",
      );
    return data;
  }

  async load(page, search) {
    const scope = this.scope;
    if (!scope) return;
    scope.controller?.abort();
    scope.controller = new AbortController();
    scope.confirming = null;
    scope.reading = true;
    const signal = scope.controller.signal;
    this.setReading(true);
    $("library-review-status").textContent = "Reading this publication…";
    try {
      const data = await this.readCandidates(scope, search, page, signal);
      if (!this.isCurrent(scope, signal)) return;
      scope.search = search;
      scope.data = data;
      library.renderReviewResults(
        data,
        scope,
        library.reviewFor(scope.kind, scope.key),
      );
    } catch (error) {
      if (this.isCurrent(scope, signal) && error.status !== 401)
        this.showError(scope, error, "Candidates could not be loaded.", true);
    } finally {
      if (this.isCurrent(scope, signal)) {
        scope.reading = false;
        this.setReading(false);
      }
    }
  }

  showError(scope, error, fallback, keepResults = false) {
    const progress = $("library-review-status");
    if (error.status === 409) {
      scope.data = null;
      $("library-review-table").replaceChildren();
      this.setReading(false);
      progress.textContent =
        "A publication version expired. Close this review and check publications.";
      return;
    }
    const message = error.message || fallback;
    progress.textContent =
      keepResults && scope.data
        ? `${message} Still showing the previous candidates.`
        : message;
  }

  async verifyCandidate(scope, uri, signal) {
    scope.confirming = signal;
    $("library-review-status").textContent = "Checking the selected candidate…";
    try {
      const result = await this.readCandidates(scope, uri, 1, signal);
      if (!this.isCurrent(scope, signal)) return false;
      if (result.items.some((candidate) => candidate.entry.uri === uri))
        return true;
      throw new Error(
        "This candidate is unavailable in the pinned publication.",
      );
    } catch (error) {
      if (this.isCurrent(scope, signal) && error.status !== 401)
        this.showError(
          scope,
          error,
          "The selected candidate could not be verified.",
        );
      return false;
    } finally {
      if (scope.confirming === signal) scope.confirming = null;
    }
  }

  async update(uri) {
    const scope = this.scope;
    if (
      !scope ||
      scope.reading ||
      scope.confirming ||
      scope.historySnapshot !== this.selection.snapshot ||
      scope.librarySnapshot !== this.currentPublication(scope)
    )
      return;
    if (uri !== null) {
      const signal = scope.controller.signal;
      if (!scope.data?.items.some((item) => item.entry.uri === uri)) return;
      if (
        !(await this.verifyCandidate(scope, uri, signal)) ||
        !this.isCurrent(scope, signal)
      )
        return;
    }
    this.save(scope, uri);
  }

  save(scope, uri) {
    try {
      library.storeReview(scope, uri);
    } catch {
      $("library-review-saved").textContent =
        "This browser could not save the review.";
      return;
    }
    const review = library.reviewFor(scope.kind, scope.key);
    if (scope.revisit) this.matchChanged(scope.revisit, uri !== null);
    library.refreshReviewBadge(scope, review);
    if (scope.data) library.renderReviewResults(scope.data, scope, review);
    else library.reviewStatus(scope, review);
    if (uri === null)
      $("library-review-saved").textContent = "Saved review removed.";
    $("library-review-saved").focus();
  }
}
