import * as charts from "./charts-v1.js?v=12";
import { exportCSV, number, renderTable, returnRate } from "./tables-v1.js?v=7";

export function render(data, context) {
  charts.discoveries(data, context);
  document.getElementById("discovery-description").textContent =
    data.observed_through
      ? `Follow-up uses complete calendar days through ${data.observed_through}. Pending artists are excluded from each return-rate denominator; a partial latest day is not treated as complete.`
      : "No recorded artists in this publication.";
  renderTable(
    "discovery-table",
    [
      "First-observed month",
      "Artists",
      "7-day returns",
      "30-day returns",
      "90-day returns",
    ],
    data.cohorts.map((item) => [
      item.month,
      number(item.artists),
      returnRate(item.returned_7, item.eligible_7, item.artists),
      returnRate(item.returned_30, item.eligible_30, item.artists),
      returnRate(item.returned_90, item.eligible_90, item.artists),
    ]),
  );
}

export function exportCohorts(data, context) {
  if (!data) return;
  const columns = [
    "Month",
    "Artists",
    "Eligible 7 days",
    "Returned 7 days",
    "Eligible 30 days",
    "Returned 30 days",
    "Eligible 90 days",
    "Returned 90 days",
  ];
  const rows = data.cohorts.map((item) => [
    item.month,
    item.artists,
    item.eligible_7,
    item.returned_7,
    item.eligible_30,
    item.returned_30,
    item.eligible_90,
    item.returned_90,
  ]);
  exportCSV("discovery", columns, rows, context);
}
