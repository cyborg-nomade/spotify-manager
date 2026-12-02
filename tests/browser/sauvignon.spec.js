import { expect, test } from "@playwright/test";
import {
  confirmAction,
  openCockpit,
  postedTo,
  resetFixture,
} from "./cockpit-fixture.js";

const startPath = "/commands/fill-sauvignon-from-lastfm";

test.beforeEach(async ({ request }) => {
  await resetFixture(request);
});

function sauvignonStart(page) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === startPath &&
      response.request().method() === "POST" &&
      response.status() === 202,
  );
}

test("Sauvignon reconnects to the exact Spotify match and preserves edition review", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await openCockpit(page);
  const wine = page.getByRole("region", { name: "Sauvignon", exact: true });
  const run = wine.getByRole("button", { name: "Run", exact: true });
  const dryRun = wine.getByLabel("Dry run");
  await expect(dryRun).toBeChecked();
  const launched = sauvignonStart(page);
  await run.click();
  const response = await launched;
  expect(new URL(response.url()).searchParams.get("dry_run")).toBe("true");
  const { job_id: jobId } = await response.json();
  const jobPath = startPath + "-jobs/" + jobId;
  const match = wine.getByRole("button", { name: /Soft Relay/ });
  await expect(match).toHaveAttribute("data-job-id", jobId);
  await expect(dryRun).toBeDisabled();
  await page.reload();
  await expect(match).toHaveAttribute(
    "data-request-id",
    "sample-sauvignon-match",
  );
  await expect(match).toHaveAttribute("data-job-id", jobId);
  const matched = postedTo(page, jobPath + "/match");
  await match.click();
  expect((await matched).postDataJSON()).toEqual({
    request_id: "sample-sauvignon-match",
    choice: "sample-sauvignon-match-album",
  });

  const edition = wine.getByRole("button", { name: /Soft Relay Expanded/ });
  await expect(edition).toContainText("12 tracks");
  await page.reload();
  await expect(edition).toBeVisible();
  await edition.focus();
  const poll = await page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === jobPath &&
      response.request().method() === "GET",
  );
  await poll.finished();
  await expect(edition).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  const selected = postedTo(page, jobPath + "/choice");
  await edition.click();
  expect((await selected).postDataJSON()).toEqual({
    choice: "sample-sauvignon-expanded",
  });
  await expect(
    wine.getByText("Sample Sauvignon review finished"),
  ).toBeVisible();
  await expect(
    wine.getByText("Soft Relay Expanded · Clear Frequencies"),
  ).toBeVisible();
  await expect(wine.getByText("Proposed", { exact: true })).toBeVisible();
  await expect(wine.getByText(/Listening week: 2024-10-28/)).toBeVisible();
  await expect(wine.locator(".blast-selection-meta")).toContainText(
    "weekly 0.830 · score 0.820 · best 94%",
  );
  await expect(dryRun).toBeEnabled();
});

test("Sauvignon confirms live runs and can stop an active match after Flush Mode starts", async ({
  page,
}) => {
  await openCockpit(page);
  const wine = page.getByRole("region", { name: "Sauvignon", exact: true });
  const run = wine.getByRole("button", { name: "Run", exact: true });
  const launches = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === startPath
    )
      launches.push(request);
  });
  await wine.getByLabel("Dry run").uncheck();
  const prompt = "Add recommended album markers to Sauvignon?";
  await confirmAction(page, run, prompt, false);
  expect(launches).toHaveLength(0);
  const launched = sauvignonStart(page);
  await confirmAction(page, run, prompt, true);
  const response = await launched;
  expect(new URL(response.url()).searchParams.get("dry_run")).toBe("false");
  const { job_id: jobId } = await response.json();
  await page.getByRole("button", { name: "Force on", exact: true }).click();
  await expect(page.locator("#flushModeState")).toHaveText("Active");
  const cancelled = postedTo(page, startPath + "-jobs/" + jobId + "/cancel");
  await wine.getByRole("button", { name: "Cancel routine" }).click();
  await cancelled;
  await expect(wine.getByText("Sample playlist job cancelled")).toBeVisible();
  await expect(run).toBeDisabled();
  await page.getByRole("button", { name: "Force off", exact: true }).click();
  await expect(run).toBeEnabled();
});
