import * as charts from "./charts-v1.js?v=12";
import {
  element,
  exportCSV,
  number,
  rankingTable,
  renderTable,
} from "./tables-v1.js?v=7";

const $ = (id) => document.getElementById(id);
export const weekdays = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

export function renderMetrics(data) {
  const values = {
    plays: data.counts.scrobbles,
    artists: data.counts.artists,
    tracks: data.counts.tracks,
    albums: data.counts.albums,
    days: data.counts.active_days,
  };
  for (const [name, value] of Object.entries(values))
    $("metric-" + name).textContent = number(value);
  $("metric-average").textContent =
    `${data.per_calendar_day.toFixed(1)} / calendar day`;
  $("metric-active-average").textContent =
    `${data.per_active_day.toFixed(1)} / active day`;
  $("metric-missing").textContent =
    `${number(data.counts.missing_album)} plays lack an album`;
}

export function clearMetrics() {
  for (const metric of ["plays", "artists", "tracks", "albums", "days"])
    $("metric-" + metric).textContent = "—";
}

export function rankingQuery(page) {
  return {
    kind: $("rank-kind").value,
    q: $("rank-search").value,
    page,
    order: $("rank-order").value,
  };
}

export function render(activity, rankings, context) {
  refreshCalendarYears(activity);
  renderCalendar(activity, context);
  renderRhythm(activity, context);
  renderRankings(rankings, context);
}

function refreshCalendarYears(activity) {
  const select = $("calendar-year");
  const previous = select.value;
  const years = [
    ...new Set(activity.days.map((item) => item.day.slice(0, 4))),
  ].reverse();
  select.replaceChildren(...years.map((year) => new Option(year, year)));
  if (years.includes(previous)) select.value = previous;
}

export function renderCalendar(activity, context) {
  if (!activity) return;
  const year = $("calendar-year").value;
  charts.calendar(activity, year, context);
  const rows = activity.days
    .filter((item) => item.day.startsWith(year))
    .map((item) => {
      const button = element("button", item.day, "entity-button");
      button.type = "button";
      button.disabled = !item.covered;
      button.dataset.day = item.day;
      return [
        button,
        number(item.plays),
        item.covered
          ? item.partial
            ? "Partial boundary day"
            : "Inside observed range"
          : "Outside observed range",
      ];
    });
  renderTable("calendar-table", ["Date", "Recorded plays", "Coverage"], rows);
}

export function renderRhythm(activity, context) {
  if (!activity) return;
  charts.rhythm(activity, $("rhythm-mode").value, context);
  renderTable(
    "rhythm-table",
    [
      "Weekday",
      "Local hour",
      "Recorded plays",
      "Covered hours",
      "Plays / covered hour",
    ],
    activity.hours.map((item) => {
      const button = element("button", weekdays[item.weekday], "entity-button");
      button.type = "button";
      button.dataset.weekday = item.weekday;
      button.dataset.hour = item.hour;
      return [
        button,
        `${String(item.hour).padStart(2, "0")}:00`,
        number(item.plays),
        item.occurrences.toFixed(2),
        item.average.toFixed(2),
      ];
    }),
  );
}

function renderRankings(rankings, context) {
  const kind = $("rank-kind").value;
  charts.rankings(rankings, kind, context);
  rankingTable("rankings-table", rankings, kind);
  const last = Math.max(1, Math.ceil(rankings.total / rankings.limit));
  $("rank-page").textContent =
    `Page ${number(rankings.page)} of ${number(last)} · ${number(rankings.total)} results`;
  $("rank-previous").disabled = rankings.page <= 1;
  $("rank-next").disabled = rankings.page >= last;
}

export function exportCalendar(activity, context) {
  if (!activity) return;
  const columns = [
    "Local date",
    "Recorded plays",
    "Inside source bounds",
    "Partial boundary day",
  ];
  const rows = activity.days.map((item) => [
    item.day,
    item.plays,
    item.covered,
    item.partial,
  ]);
  exportCSV("calendar", columns, rows, context);
}

export function exportRhythm(activity, context) {
  if (!activity) return;
  const columns = [
    "Weekday (Monday=0)",
    "Local hour",
    "Recorded plays",
    "Covered hours",
    "Plays per covered hour",
  ];
  const rows = activity.hours.map((item) => [
    item.weekday,
    item.hour,
    item.plays,
    item.occurrences,
    item.average,
  ]);
  exportCSV("rhythm", columns, rows, context);
}

export function exportRankings(rankings, context) {
  if (!rankings) return;
  const columns = ["Name", "Artist", "Recorded plays", "Share", "Identity"];
  const rows = rankings.items.map((item) => [
    item.name,
    item.artist,
    item.plays,
    item.share,
    item.key,
  ]);
  exportCSV("rankings", columns, rows, context);
}
