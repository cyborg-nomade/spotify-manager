import { playlistReviews } from "./library-v1.js?v=15";
import * as playlist from "./playlist-preview-v1.js?v=21";
import { persistSelection, selectionQuery } from "./selection-v1.js?v=2";
import { download } from "./tables-v1.js?v=7";

const $ = (id) => document.getElementById(id);
const endpoint = "/lastfm/analytics/playlist-preview";

export class PlaylistPreview {
  constructor(
    selection,
    { parameters, request, readPublication, reload, refresh },
  ) {
    this.selection = selection;
    this.request = request;
    this.readPublication = readPublication;
    this.reload = reload;
    this.refresh = refresh;
    this.page = 1;
    this.destination = "new";
    this.scope = null;
    this.data = null;
    this.pageController = null;
    this.exporting = false;
    const view = parameters.get("playlist_view");
    if (["tracks", "duplicates", "unresolved"].includes(view))
      $("playlist-view").value = view;
    this.bindControls();
  }

  bindControls() {
    $("playlist-view").addEventListener("change", (event) => {
      this.showPage(event.target.value, 1);
    });
    $("playlist-previous").addEventListener("click", () => this.changePage(-1));
    $("playlist-next").addEventListener("click", () => this.changePage(1));
    $("playlist-refresh").addEventListener("click", () => this.refresh());
    $("playlist-export").addEventListener("click", () => this.exportCSV());
  }

  get reading() {
    return this.pageController !== null;
  }

  clear() {
    this.pageController?.abort();
    this.pageController = null;
    this.data = null;
    this.exporting = false;
    this.syncControls();
  }

  reset() {
    this.clear();
    this.scope = null;
    this.resetDestination();
    playlist.render({}, this.selection.timezone);
  }

  resetDestination() {
    this.destination = "new";
  }

  prepareExistingDestination() {
    this.destination = "existing";
    this.page = 1;
    $("playlist-view").value = "tracks";
  }

  async load(signal) {
    try {
      const status = await this.readPublication(signal);
      signal.throwIfAborted();
      if (!status.snapshot)
        return { unavailable: status.message, checking: status.checking };
      const params = selectionQuery(this.selection, {
        library_snapshot: status.snapshot,
      });
      const reviews = playlistReviews({
        historySnapshot: params.snapshot,
        librarySnapshot: params.library_snapshot,
      });
      if (reviews.length > 1000)
        return {
          unavailable:
            "This preview supports up to 1,000 current track reviews.",
        };
      const source = { params, body: { reviews } };
      const scope = JSON.stringify(source);
      const page = scope === this.scope ? this.page : 1;
      const data = await this.readPage(
        source,
        $("playlist-view").value,
        page,
        signal,
      );
      return {
        ...data,
        scope,
        exportRequest: source,
        checking: status.checking,
        unavailable: status.state === "stale" ? status.message : null,
      };
    } catch (error) {
      if (
        signal.aborted ||
        error.name === "AbortError" ||
        [401, 409].includes(error.status)
      )
        throw error;
      return {
        unavailable:
          error.message || "The playlist preview could not be loaded.",
      };
    }
  }

  async readPage({ params, body }, view, page, signal) {
    const result = await this.request(
      endpoint,
      { ...params, view, page },
      signal,
      "POST",
      { body },
    );
    signal.throwIfAborted();
    if (
      result.snapshot !== params.snapshot ||
      result.data.library_snapshot !== params.library_snapshot
    )
      throw new Error(
        "The playlist sources changed. Check publication and try again.",
      );
    return result.data;
  }

  render(data) {
    this.data = data;
    if (data.options) {
      this.scope = data.scope;
      this.page = data.options.page;
      $("playlist-view").value = data.options.view;
    }
    playlist.render(data, this.selection.timezone);
    this.syncControls();
  }

  syncControls() {
    const current = this.data;
    const options = current?.options;
    const hasTracks = Boolean(current?.summary?.playlist_tracks);
    $("playlist-export").disabled = this.exporting || !hasTracks;
    $("history-spotify-export").disabled = !hasTracks;
    $("playlist-table").setAttribute("aria-busy", String(this.reading));
    $("playlist-previous").disabled =
      this.reading || !options || options.page <= 1;
    $("playlist-next").disabled =
      this.reading || !options || options.page * options.limit >= current.total;
  }

  changePage(direction) {
    const options = this.data?.options;
    if (options && !this.reading)
      this.showPage(options.view, options.page + direction);
  }

  async showPage(view, page) {
    const current = this.data;
    if (!current?.exportRequest) {
      this.page = page;
      this.reload();
      return;
    }
    this.pageController?.abort();
    const controller = new AbortController();
    this.pageController = controller;
    const signal = controller.signal;
    this.syncControls();
    $("playlist-message").textContent = "Reading this playlist page…";
    try {
      const data = await this.readPage(
        current.exportRequest,
        view,
        page,
        signal,
      );
      if (signal.aborted) return;
      this.render({ ...current, ...data });
      persistSelection(this.selection);
    } catch (error) {
      if (signal.aborted || error.status === 401) return;
      $("playlist-view").value = current.options.view;
      $("playlist-message").textContent =
        error.status === 409
          ? "A publication version expired. Check publication to continue."
          : "This playlist page could not be loaded. The previous results are still visible. Try again.";
    } finally {
      if (this.pageController === controller) {
        this.pageController = null;
        this.syncControls();
      }
    }
  }

  async exportCSV() {
    const current = this.data;
    if (!current?.summary?.playlist_tracks || this.exporting) return;
    this.exporting = true;
    this.syncControls();
    const { params, body } = current.exportRequest;
    const signal = this.selection.controller.signal;
    try {
      const blob = await this.request(
        `${endpoint}/csv`,
        params,
        signal,
        "POST",
        { body, blob: true },
      );
      if (!signal.aborted)
        download(`listening-playlist-${params.from}-${params.to}.csv`, blob);
    } catch (error) {
      if (!signal.aborted && error.status !== 401)
        $("playlist-message").textContent =
          error.status === 409
            ? "A publication version expired. Check publication before exporting."
            : "The playlist CSV could not be downloaded. Try again.";
    } finally {
      if (!signal.aborted) {
        this.exporting = false;
        this.syncControls();
      }
    }
  }

  spotifySelection() {
    const current = this.data;
    if (!current?.summary?.playlist_tracks) return null;
    const { params, body } = current.exportRequest;
    return {
      name: `Listening history · ${params.from} to ${params.to}`,
      destination: this.destination,
      params,
      source: { kind: "history", reviews: body.reviews },
    };
  }
}
