import * as charts from "./charts-v1.js?v=12";
import * as rediscovery from "./rediscovery-v1.js?v=20";
import {
  entityButton,
  exportCSV,
  number,
  recordedTime,
  renderTable,
} from "./tables-v1.js?v=7";

const $ = (id) => document.getElementById(id);

export class Rediscover {
  constructor(
    selection,
    {
      parameters,
      request,
      analytics,
      context,
      readPublication,
      reload,
      refresh,
      openSpotify,
      openTrackPreview,
    },
  ) {
    this.selection = selection;
    this.request = request;
    this.analytics = analytics;
    this.context = context;
    this.readPublication = readPublication;
    this.reload = reload;
    this.refresh = refresh;
    this.openSpotify = openSpotify;
    this.openTrackPreview = openTrackPreview;
    this.favorites = null;
    this.restoreControls(parameters);
    this.bindControls();
  }

  restoreControls(parameters) {
    $("revisit-history").value =
      parameters.get("revisit_history") === "selection" ? "selection" : "year";
    const horizon = parameters.get("revisit_horizon");
    if (["30", "90", "365"].includes(horizon))
      $("revisit-horizon").value = horizon;
    $("revisit-plays").value = Math.max(
      1,
      Math.min(1000000, Number(parameters.get("revisit_plays")) || 50),
    );
    $("revisit-weeks").value = Math.max(
      1,
      Math.min(5200, Number(parameters.get("revisit_weeks")) || 3),
    );
    $("revisit-from").value = parameters.get("revisit_from") || "";
    $("revisit-to").value = parameters.get("revisit_to") || "";
    rediscovery.configureDates();
  }

  bindControls() {
    $("rediscovery-filters").addEventListener("submit", (event) => {
      event.preventDefault();
      this.reload();
    });
    $("revisit-history").addEventListener("change", () =>
      this.configureHistory(),
    );
    $("revisit-filters").addEventListener("submit", (event) => {
      event.preventDefault();
      this.refresh();
    });
    $("revisit-table").addEventListener("change", (event) =>
      rediscovery.changeChoice(event.target),
    );
    $("revisit-preview").addEventListener("click", () =>
      rediscovery.preview(this.request),
    );
    $("revisit-export").addEventListener("click", () => rediscovery.csv());
    $("revisit-spotify-export").addEventListener("click", () => {
      const selection = rediscovery.spotifySelection();
      if (selection) this.openSpotify(selection, this.request);
    });
    $("revisit-blast-preview").addEventListener("click", () => {
      this.openTrackPreview(rediscovery.historicalRange());
    });
  }

  configureHistory() {
    const dates = rediscovery.historicalRange();
    if (!$("revisit-from").value)
      $("revisit-from").value = dates?.start || this.selection.from;
    if (!$("revisit-to").value)
      $("revisit-to").value = dates?.end || this.selection.to;
    rediscovery.configureDates();
  }

  setHistoricalRange({ start, end }) {
    $("revisit-history").value = "selection";
    $("revisit-from").value = start;
    $("revisit-to").value = end;
    rediscovery.configureDates();
  }

  prepareSelection() {
    if (this.selection.tab === "rediscovery") {
      this.favorites = null;
      rediscovery.cancelRead();
    } else {
      this.clear();
    }
  }

  clear() {
    this.favorites = null;
    rediscovery.clear();
  }

  matchContext(index) {
    return rediscovery.matchContext(index);
  }

  refreshMatch(context, included) {
    rediscovery.refreshMatch(context, included);
  }

  favoritesQuery() {
    return {
      kind: $("rediscovery-kind").value,
      minimum_plays: $("minimum-plays").value,
      minimum_gap: $("minimum-gap").value,
    };
  }

  load(signal) {
    return Promise.all([
      this.analytics("rediscovery", this.favoritesQuery(), signal),
      this.loadArtists(signal),
    ]);
  }

  async loadArtists(signal) {
    try {
      const status = await this.readPublication(signal).catch((error) => {
        if (error.name === "AbortError" || [401, 409].includes(error.status))
          throw error;
        return {};
      });
      signal.throwIfAborted();
      const history = $("revisit-history").value;
      const params = {
        snapshot: this.selection.snapshot,
        from:
          history === "selection"
            ? $("revisit-from").value
            : this.selection.from,
        to: history === "selection" ? $("revisit-to").value : this.selection.to,
        tz: this.selection.timezone,
        history,
        horizon: $("revisit-horizon").value,
        minimum_plays: $("revisit-plays").value,
        minimum_weeks: $("revisit-weeks").value,
      };
      if (status.snapshot) params.library_snapshot = status.snapshot;
      const result = await this.request(
        "/lastfm/analytics/rediscovery/artists",
        params,
        signal,
      );
      return {
        ...result,
        checking: status.checking,
        libraryMessage: status.state === "stale" ? status.message : null,
      };
    } catch (error) {
      if (
        signal.aborted ||
        error.name === "AbortError" ||
        [401, 409].includes(error.status)
      )
        throw error;
      return {
        message: error.message || "Artist rediscovery could not be loaded.",
      };
    }
  }

  render([favorites, artists]) {
    this.favorites = favorites;
    const kind = $("rediscovery-kind").value;
    const context = this.context();
    charts.rediscovery(favorites, kind, context);
    $("rediscovery-description").textContent =
      `Analysis date: ${favorites.as_of}. ${number(favorites.total)} matching favorites; showing up to 100 with the most historical plays. Later scrobbles are excluded.`;
    renderTable(
      "rediscovery-table",
      [
        "Favorite / artist",
        "Historical plays",
        "Last recorded",
        "Days since last",
      ],
      favorites.items.map((item) => [
        entityButton(item.entity, kind),
        number(item.entity.plays),
        recordedTime(item.entity.last_ms, context.timezone),
        number(item.days_since_last),
      ]),
    );
    rediscovery.render(artists);
    return artists.checking;
  }

  exportFavorites() {
    if (!this.favorites) return;
    const headers = [
      "Name",
      "Artist",
      "Historical plays",
      "Days since last",
      "First recorded UTC",
      "Last recorded UTC",
    ];
    const rows = this.favorites.items.map((item) => [
      item.entity.name,
      item.entity.artist,
      item.entity.plays,
      item.days_since_last,
      new Date(item.entity.first_ms).toISOString(),
      new Date(item.entity.last_ms).toISOString(),
    ]);
    exportCSV("rediscovery", headers, rows, this.context());
  }
}
