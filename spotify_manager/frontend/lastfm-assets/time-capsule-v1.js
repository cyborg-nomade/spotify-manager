import * as charts from "./charts-v1.js?v=12";
import { eraHighlight, groupedEraOrder } from "./eras-v1.js?v=7";
import { persistSelection } from "./selection-v1.js?v=2";
import {
  element,
  exportCSV,
  number,
  percent,
  renderTable,
} from "./tables-v1.js?v=7";

const $ = (id) => document.getElementById(id);

function coverageLabel(item) {
  if (!item.covered) return "Outside observed range";
  return item.partial ? "Partial boundary period" : "Inside observed range";
}

function periodButton(item) {
  const button = element("button", item.label, "entity-button");
  button.type = "button";
  button.dataset.periodStart = item.start;
  button.dataset.periodEnd = item.end;
  button.disabled = !item.covered;
  return button;
}

function renderAnniversaries(data, context) {
  $("anniversary-description").textContent =
    `Anniversary: ${data.as_of.slice(5)} · earlier years before ${data.as_of}. Source coverage: ${data.observed_from || "none"} → ${data.observed_through || "none"} · ${context.timezone}. Zero means no recorded plays; dates outside coverage remain labeled.`;
  charts.anniversaries(data, {
    ...context,
    from: data.observed_from || context.from,
    to: data.as_of,
  });
  renderTable(
    "anniversary-table",
    [
      "Local date",
      "Recorded plays",
      "Artists",
      "Leading artists (up to 5)",
      "Coverage",
    ],
    data.days.map((item) => {
      const button = element("button", item.day, "entity-button");
      button.type = "button";
      button.dataset.day = item.day;
      button.disabled = !item.covered;
      return [
        button,
        number(item.plays),
        number(item.artists),
        item.top_artists
          .map((artist) => `${artist.name} (${number(artist.plays)})`)
          .join(" · ") || "—",
        coverageLabel(item),
      ];
    }),
  );
}

function renderEraDescription(data) {
  $("eras-description").textContent =
    `${data.periods.length} ${data.grain === "month" ? "monthly" : "yearly"} periods in the selected range. ${data.grain === "year" ? "Selections longer than 240 months use calendar years to keep comparisons readable. " : ""}Partial selection and source boundaries are labeled. Select a matrix cell or use the period selector and table.`;
}

function renderComparisonDescription(data, reference, comparison) {
  const from = data.periods[reference].label;
  const score =
    comparison === null ? null : data.similarities[reference][comparison];
  $("era-comparison").textContent =
    comparison === null
      ? `Comparing every period with ${from}. Open a period to inspect its recorded plays.`
      : `${from} ↔ ${data.periods[comparison].label}: ${score === null ? "not comparable (one or both periods have no recorded plays)" : percent(score) + " artist-share similarity"}.`;
}

export class TimeCapsule {
  constructor(selection, { context, revisit }) {
    this.selection = selection;
    this.context = context;
    this.revisit = revisit;
    this.clear();

    $("era-grouped").addEventListener("change", (event) => {
      this.selection.eraGrouped = event.currentTarget.checked;
      this.renderEras();
    });
    $("era-threshold").addEventListener("input", (event) => {
      $("era-threshold-value").textContent = `${event.currentTarget.value}%`;
    });
    $("era-threshold").addEventListener("change", (event) => {
      this.selection.eraThreshold = Number(event.currentTarget.value);
      this.renderEras();
    });
    $("era-reference").addEventListener("change", (event) => {
      this.selection.eraReference = event.currentTarget.value;
      this.renderEraTable();
      persistSelection(this.selection);
    });
    $("era-revisit").addEventListener("click", () => this.revisitReference());
  }

  clear() {
    this.anniversaries = null;
    this.eras = null;
    this.order = [];
    this.groupedOrder = null;
  }

  render(anniversaries, eras) {
    this.anniversaries = anniversaries;
    this.eras = eras;
    this.groupedOrder = null;
    renderAnniversaries(anniversaries, this.context());
    renderEraDescription(eras);
    if (
      !eras.periods.some((item) => item.label === this.selection.eraReference)
    ) {
      const fallback =
        eras.periods.findLast((item) => item.plays) || eras.periods.at(-1);
      this.selection.eraReference = fallback?.label;
    }
    this.renderEras();
  }

  renderEras() {
    const data = this.eras;
    if (!data) return;
    const { eraGrouped, eraThreshold } = this.selection;
    if (eraGrouped && !this.groupedOrder)
      this.groupedOrder = groupedEraOrder(data);
    this.order = eraGrouped
      ? this.groupedOrder
      : data.periods.map((_item, index) => index);
    this.renderControls();
    charts.eras(data, this.context(), {
      order: this.order,
      grouped: eraGrouped,
      threshold: eraThreshold / 100,
    });
    this.renderEraTable();
    persistSelection(this.selection);
  }

  renderControls() {
    const { eraGrouped, eraReference, eraThreshold } = this.selection;
    $("era-grouped").checked = eraGrouped;
    $("era-threshold").value = eraThreshold;
    $("era-threshold-value").textContent = `${eraThreshold}%`;
    $("era-view-description").textContent =
      `${eraGrouped ? "Periods are grouped by similarity of their artist mix; empty periods appear last." : "Periods follow calendar order."} Comparisons below ${eraThreshold}% are dimmed. Gray self-comparisons are kept separate. Scores, tables, and exports retain all observations.`;
    $("era-reference").replaceChildren(
      ...this.order.map((index) => {
        const item = this.eras.periods[index];
        return new Option(
          `${item.label}${item.plays ? "" : " · no recorded plays"}`,
          item.label,
        );
      }),
    );
    $("era-reference").value = eraReference;
  }

  renderEraTable(comparison = null) {
    const data = this.eras;
    if (!data) return;
    const { eraReference, eraThreshold } = this.selection;
    const reference = data.periods.findIndex(
      (item) => item.label === eraReference,
    );
    if (reference < 0) return;
    $("era-reference").value = eraReference;
    $("era-revisit").disabled = !data.periods[reference].plays;
    renderComparisonDescription(data, reference, comparison);
    renderTable(
      "eras-table",
      [
        "Period",
        "Recorded plays",
        "Artists",
        `Similarity to ${eraReference}`,
        "Coverage",
        "Highlight status",
      ],
      this.order.map((index) => {
        const item = data.periods[index];
        const score = data.similarities[reference][index];
        return [
          periodButton(item),
          number(item.plays),
          number(item.artists),
          score === null ? "Not comparable" : percent(score),
          coverageLabel(item),
          eraHighlight(score, reference === index, eraThreshold / 100),
        ];
      }),
    );
  }

  selectComparison(reference, comparison) {
    const period = this.eras?.periods[reference];
    if (!period || !this.eras.periods[comparison]) return;
    this.selection.eraReference = period.label;
    this.renderEraTable(comparison);
    persistSelection(this.selection);
  }

  revisitReference() {
    const period = this.eras?.periods.find(
      (item) => item.label === this.selection.eraReference,
    );
    if (period?.plays) this.revisit(period);
  }

  exportChart(name) {
    const data = name === "anniversaries" ? this.anniversaries : this.eras;
    if (!data) return;
    const context = this.context();
    const from =
      name === "anniversaries"
        ? data.observed_from || context.from
        : context.from;
    charts.exportChart(name, { ...context, from });
  }

  exportAnniversaries() {
    const data = this.anniversaries;
    if (!data) return;
    const columns = [
      "Local date",
      "Recorded plays",
      "Artists",
      "Inside source bounds",
      "Partial boundary day",
      "Leading artists (up to 5)",
      "Anniversary as of",
      "Observed from",
      "Observed through",
    ];
    const rows = data.days.map((item) => [
      item.day,
      item.plays,
      item.artists,
      item.covered,
      item.partial,
      item.top_artists
        .map((artist) => `${artist.name} (${artist.plays})`)
        .join(" · "),
      data.as_of,
      data.observed_from,
      data.observed_through,
    ]);
    const context = this.context();
    exportCSV("anniversaries", columns, rows, {
      ...context,
      from: data.observed_from || context.from,
    });
  }

  exportEras() {
    const data = this.eras;
    if (!data) return;
    const { eraGrouped, eraThreshold } = this.selection;
    const columns = [
      "Period",
      "Selected from",
      "Selected through",
      "Recorded plays",
      "Artists",
      "Inside source bounds",
      "Partial period",
      ...this.order.map((index) => data.periods[index].label),
    ];
    const rows = this.order.map((index) => {
      const item = data.periods[index];
      return [
        item.label,
        item.start,
        item.end,
        item.plays,
        item.artists,
        item.covered,
        item.partial,
        ...this.order.map(
          (column) => data.similarities[index][column] ?? "Not comparable",
        ),
      ];
    });
    const notes = [
      [
        "Period ordering",
        eraGrouped
          ? "Grouped by similarity (average linkage)"
          : "Chronological",
      ],
      ["Highlight minimum (%)", eraThreshold],
      ["Color bands (%)", "<2; 2–5; 5–10; 10–20; 20–35; ≥35"],
      ["Values", "Full matrix; highlighting does not filter scores"],
    ];
    exportCSV("eras", columns, rows, { ...this.context(), notes });
  }
}
