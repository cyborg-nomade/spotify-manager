import * as charts from "./charts-v1.js?v=12";
import {
  entityButton,
  exportCSV,
  number,
  percent,
  renderTable,
} from "./tables-v1.js?v=7";

const $ = (id) => document.getElementById(id);
const comparisonColumns = [
  "Artist",
  "Previous plays",
  "Selected plays",
  "Previous share",
  "Selected share",
];

export function evolutionQuery() {
  return { grain: $("grain").value };
}

export function render(evolution, comparison, context) {
  renderEvolution(evolution, context);
  charts.breadth(evolution, context);
  charts.comparison(comparison, context);
  renderEvolutionTables(evolution);
  renderComparisonTable(comparison);
}

export function renderEvolution(evolution, context) {
  if (!evolution) return;
  charts.evolution(evolution, $("evolution-mode").value, context);
}

function evolutionColumns(evolution) {
  return ["Period", ...evolution.series.map((item) => item.name)];
}

function evolutionRows(evolution) {
  return evolution.buckets.map((bucket, index) => [
    bucket,
    ...evolution.series.map((item) => item.counts[index]),
  ]);
}

function breadthRows(evolution) {
  return evolution.buckets.map((bucket, index) => {
    const { artists, tracks, top_artist_share } = evolution.breadth[index];
    return [bucket, artists, tracks, top_artist_share];
  });
}

function renderEvolutionTables(evolution) {
  renderTable(
    "evolution-table",
    evolutionColumns(evolution),
    evolutionRows(evolution).map(([bucket, ...counts]) => [
      bucket,
      ...counts.map(number),
    ]),
  );
  renderTable(
    "breadth-table",
    ["Period", "Artists", "Tracks", "Top-artist share"],
    breadthRows(evolution).map(([bucket, artists, tracks, share]) => [
      bucket,
      number(artists),
      number(tracks),
      percent(share),
    ]),
  );
}

function renderComparisonTable(comparison) {
  $("comparison-description").textContent =
    `Selected period: ${number(comparison.current_total)} plays. Previous period ${comparison.previous_start} → ${comparison.previous_end}: ${number(comparison.previous_total)} plays.${comparison.previous_covered ? "" : " The earlier period extends beyond fully observed source coverage."} The table shows count and share changes separately.`;
  renderTable(
    "comparison-table",
    [...comparisonColumns, "Share change (pp)"],
    comparison.items.map((item) => [
      entityButton(item, "artist"),
      number(item.previous),
      number(item.current),
      percent(item.previous_share),
      percent(item.current_share),
      ((item.current_share - item.previous_share) * 100).toFixed(1),
    ]),
  );
}

export function exportEvolution(evolution, context) {
  if (!evolution) return;
  exportCSV(
    "evolution",
    evolutionColumns(evolution),
    evolutionRows(evolution),
    context,
  );
}

export function exportBreadth(evolution, context) {
  if (!evolution) return;
  const columns = ["Period", "Artists", "Tracks", "Top artist share"];
  exportCSV("breadth", columns, breadthRows(evolution), context);
}

export function exportComparison(comparison, context) {
  if (!comparison) return;
  const rows = comparison.items.map((item) => [
    item.name,
    item.previous,
    item.current,
    item.previous_share,
    item.current_share,
  ]);
  exportCSV("comparison", comparisonColumns, rows, context);
}
