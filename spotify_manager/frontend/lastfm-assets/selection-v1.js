export const listeningViews = [
  "overview",
  "taste",
  "discovery",
  "rediscovery",
  "capsule",
  "library",
  "playlist-preview",
  "tags",
  "origins",
  "quilt",
  "sessions",
  "scrobble-map",
];

const $ = (id) => document.getElementById(id);
const defaultTimezone = "Europe/Berlin";

export function readSelection(parameters) {
  let timezone = parameters.get("tz") || defaultTimezone;
  let timezoneNotice = "";
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone });
  } catch {
    timezone = defaultTimezone;
    timezoneNotice =
      "The linked timezone was unrecognized; showing Europe/Berlin.";
  }

  return {
    from: parameters.get("from"),
    to: parameters.get("to"),
    timezone,
    artist: parameters.get("artist"),
    artistName: parameters.get("artist_name") || "",
    weekday: parameters.has("weekday")
      ? Number(parameters.get("weekday"))
      : null,
    hour: parameters.has("hour") ? Number(parameters.get("hour")) : null,
    tab: listeningViews.includes(parameters.get("tab"))
      ? parameters.get("tab")
      : "overview",
    preset:
      parameters.get("preset") || (parameters.has("from") ? null : "year"),
    eraReference: parameters.get("era_ref"),
    eraGrouped: parameters.get("era_order") === "grouped",
    eraThreshold: Math.round(
      Math.max(0, Math.min(100, Number(parameters.get("era_min")) || 0)),
    ),
    selectedSession: /^\d{1,13}$/.test(parameters.get("session") || "")
      ? parameters.get("session")
      : null,
    selected: parameters.has("entity")
      ? { kind: parameters.get("kind"), key: parameters.get("entity") }
      : null,
    timezoneNotice,
  };
}

export function localDay(timestamp, timezone) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(timestamp));
  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );
  return `${values.year}-${values.month}-${values.day}`;
}

export function shiftDay(day, distance) {
  const value = new Date(`${day}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + distance);
  return value.toISOString().slice(0, 10);
}

export function lastYearStart(day) {
  const [year, month, date] = day.split("-").map(Number);
  const maximum = new Date(Date.UTC(year - 1, month, 0)).getUTCDate();
  const previous = new Date(
    Date.UTC(year - 1, month - 1, Math.min(date, maximum)),
  );
  return shiftDay(previous.toISOString().slice(0, 10), 1);
}

export function formatMapPeriod(period) {
  return period.start === period.end
    ? period.start
    : `${period.start} → ${period.end}`;
}

export function selectionQuery(state, extra = {}) {
  const values = {
    from: state.from,
    to: state.to,
    tz: state.timezone,
    snapshot: state.snapshot,
  };
  if (state.artist) values.artist = state.artist;
  if (state.weekday !== null) values.weekday = state.weekday;
  if (state.hour !== null) values.hour = state.hour;
  return { ...values, ...extra };
}

export function persistSelection(state) {
  const url = new URL(location.href);
  url.search = "";
  const values = {
    from: state.from,
    to: state.to,
    tz: state.timezone,
    tab: state.tab,
  };
  if (state.preset) values.preset = state.preset;
  if (state.tab === "library") {
    values.library_kind = $("library-kind").value;
    values.library_status = $("library-status").value;
    values.library_min = $("library-minimum").value;
    if ($("library-search").value) values.library_q = $("library-search").value;
  }
  if (state.tab === "playlist-preview")
    values.playlist_view = $("playlist-view").value;
  if (state.tab === "rediscovery") {
    values.revisit_history = $("revisit-history").value;
    values.revisit_horizon = $("revisit-horizon").value;
    values.revisit_plays = $("revisit-plays").value;
    values.revisit_weeks = $("revisit-weeks").value;
    if ($("revisit-from").value) values.revisit_from = $("revisit-from").value;
    if ($("revisit-to").value) values.revisit_to = $("revisit-to").value;
  }
  if (state.tab === "sessions") {
    values.session_gap = $("session-gap").value;
    values.session_min = $("session-minimum").value;
    values.session_order = $("session-order").value;
    if (state.selectedSession !== null) values.session = state.selectedSession;
  }
  if (state.tab === "quilt") {
    values.quilt_size = $("quilt-size").value;
    values.quilt_labels = String($("quilt-labels").checked);
    if ($("quilt-search").value) values.quilt_q = $("quilt-search").value;
  }
  if (state.tab === "origins") {
    values.origin_metric = $("origin-metric").value;
    values.origin_evidence = $("origin-evidence").value;
    if ($("origin-country").value)
      values.origin_country = $("origin-country").value;
    if ($("origin-search").value) values.origin_q = $("origin-search").value;
  }
  if (state.tab === "tags") {
    values.tags_per_artist = $("tag-per-artist").value;
    values.tag_display = $("tag-display").value;
    if ($("tag-filter").value) values.tag = $("tag-filter").value;
    if ($("tag-search").value) values.tag_q = $("tag-search").value;
  }
  if (state.tab === "capsule" && state.eraReference)
    values.era_ref = state.eraReference;
  if (state.tab === "capsule") {
    values.era_order = state.eraGrouped ? "grouped" : "chronological";
    values.era_min = state.eraThreshold;
  }
  if (state.artist) {
    values.artist = state.artist;
    values.artist_name = state.artistName;
  }
  if (state.weekday !== null) values.weekday = state.weekday;
  if (state.hour !== null) values.hour = state.hour;
  if (state.selected) {
    values.kind = state.selected.kind;
    values.entity = state.selected.key;
  }
  for (const [key, value] of Object.entries(values))
    url.searchParams.set(key, value);
  history.replaceState(null, "", url);
}
