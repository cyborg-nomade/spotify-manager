import * as charts from "./charts-v1.js?v=12";
import { formatMapPeriod } from "./selection-v1.js?v=2";
import { element, exportCSV, number, renderTable } from "./tables-v1.js?v=7";

const $ = (id) => document.getElementById(id);

export function render(data, context) {
  const points = $("scrobble-map-points");
  points.disabled = !data.points?.length;
  if (points.disabled) points.checked = false;
  $("scrobble-map-mode-note").textContent =
    points.disabled && data.plays
      ? "Choose up to 31 days and 5,000 plays to see individual scrobbles."
      : "";
  renderMode(data, context);
  const observed = data.observed_from
    ? `Published history spans ${data.observed_from} → ${data.observed_through}.`
    : "The published history has no recorded plays.";
  $("scrobble-map-summary").textContent =
    `${number(data.plays)} recorded plays · ${number(data.periods.length)} ${data.grain} columns · ${context.timezone}. ${observed}`;
  const periods = $("scrobble-map-period");
  periods.replaceChildren(
    ...data.periods.map(
      (period, index) => new Option(formatMapPeriod(period), index),
    ),
  );
  periods.value = data.cells.at(-1)?.period ?? data.periods.length - 1;
  renderHours(data);
}

export function renderMode(data, context) {
  if (!data) return;
  charts.scrobbleMap(data, context, $("scrobble-map-points").checked);
}

export function renderHours(data) {
  if (!data) return;
  const index = Number($("scrobble-map-period").value);
  const period = data.periods[index];
  if (!period) return;
  const outside =
    !data.observed_from ||
    period.end < data.observed_from ||
    period.start > data.observed_through;
  $("scrobble-map-period-note").textContent = outside
    ? "This period is outside the published history."
    : "Hours without a linked count have no matching plays in this period.";
  const byHour = new Map(
    data.cells
      .filter((cell) => cell.period === index)
      .map((cell) => [cell.hour, cell.plays]),
  );
  const rows = Array.from({ length: 24 }, (_, hour) => {
    const time = String(hour).padStart(2, "0") + ":00";
    const count = byHour.get(hour);
    if (!count) return [time, outside ? "—" : "0"];
    return [time, hourButton(index, hour, time, count)];
  });
  renderTable("scrobble-map-hours", ["Local hour", "Recorded plays"], rows);
}

function hourButton(period, hour, time, count) {
  const button = element("button", number(count), "small-button");
  button.type = "button";
  button.setAttribute(
    "aria-label",
    `View ${number(count)} recorded plays at ${time}`,
  );
  button.addEventListener("click", () => {
    const detail = { type: "scrobble-map", period, hour };
    document.dispatchEvent(new CustomEvent("listening:select", { detail }));
  });
  return button;
}

export function scopeForCell(data, index, hour) {
  const period = data?.periods[index];
  if (!period) return null;
  const select = $("scrobble-map-period");
  if (Number(select.value) !== index) {
    select.value = index;
    renderHours(data);
  }
  return { from: period.start, to: period.end, hour };
}

export function exportMap(data, context) {
  if (!data) return;
  if ($("scrobble-map-points").checked) return exportPoints(data, context);
  return exportDensity(data, context);
}

function exportPoints(data, context) {
  const columns = ["Local date", "Local time", "Recorded timestamp UTC"];
  const rows = data.points.map((point) => [
    data.periods[point.period].start,
    new Date(point.local_ms).toISOString().slice(11, 23),
    new Date(point.timestamp_ms).toISOString(),
  ]);
  const notes = [
    ["Calendar grain", data.grain],
    ["Scope", "One row per recorded play"],
  ];
  exportCSV("scrobble-map", columns, rows, { ...context, notes });
}

function exportDensity(data, context) {
  const columns = [
    "Period from",
    "Period through",
    "Local hour",
    "Recorded plays",
  ];
  const rows = data.cells.map((cell) => {
    const { start, end } = data.periods[cell.period];
    return [start, end, cell.hour, cell.plays];
  });
  const notes = [
    ["Calendar grain", data.grain],
    [
      "Scope",
      "Every populated cell; blank cells have no matching recorded plays",
    ],
  ];
  exportCSV("scrobble-map", columns, rows, { ...context, notes });
}
