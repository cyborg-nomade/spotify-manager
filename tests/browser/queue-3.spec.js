import { expect, test } from "@playwright/test";
import {
  confirmAction,
  openCockpit,
  postedTo,
  resetFixture,
} from "./cockpit-fixture.js";

const startPath = "/commands/flush-queue-3";

test.beforeEach(async ({ request }) => {
  await resetFixture(request);
});

function queue3Launch(page) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === startPath &&
      response.request().method() === "POST" &&
      response.status() === 202,
  );
}

test("Queue 3 restores a release decision and ignores a late poll after advancing", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openCockpit(page);
  const queue = page.getByRole("region", { name: "The queue 3" });
  const dryRun = queue.getByLabel("Dry run");
  await expect(dryRun).toBeChecked();
  const launched = queue3Launch(page);
  await queue.getByRole("button", { name: "Run", exact: true }).click();
  const response = await launched;
  expect(new URL(response.url()).searchParams.get("dry_run")).toBe("true");
  const { job_id: jobId } = await response.json();
  const jobPath = startPath + "-jobs/" + jobId;
  await expect(dryRun).toBeDisabled();
  await page.reload();
  const advance = queue.getByRole("button", { name: "Advance", exact: true });
  await expect(queue.getByText("Current · Soft Relay")).toBeVisible();
  await expect(queue.getByText("Next · Oblique Signals")).toBeVisible();
  await advance.focus();
  const regularPoll = await page.waitForResponse(
    (poll) => new URL(poll.url()).pathname === jobPath,
  );
  await regularPoll.finished();
  await expect(advance).toBeFocused();

  let capture;
  const parked = new Promise((resolve) => {
    capture = resolve;
  });
  await page.route(
    "**" + jobPath,
    async (route) => {
      capture({ route, response: await route.fetch() });
    },
    { times: 1 },
  );
  const stale = await parked;
  expect((await stale.response.json()).queue_3_pending_choice.kind).toBe(
    "release",
  );
  const submitted = postedTo(page, jobPath + "/choice");
  await advance.click();
  expect((await submitted).postDataJSON()).toEqual({ choice: "advance" });
  const composer = queue.getByRole("button", { name: /Sample composer works/ });
  await expect(composer).toBeVisible();
  const staleDelivered = page.waitForResponse(async (poll) => {
    if (new URL(poll.url()).pathname !== jobPath || !poll.ok()) return false;
    return (await poll.json()).queue_3_pending_choice?.kind === "release";
  });
  await stale.route.fulfill({ response: stale.response });
  await staleDelivered;
  await expect(composer).toBeVisible();
  await expect(advance).toBeHidden();

  await page.setViewportSize({ width: 320, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  const chosen = postedTo(page, jobPath + "/choice");
  await composer.click();
  expect((await chosen).postDataJSON()).toEqual({ choice: "sample-composer" });
  await expect(queue.getByText("Sample Queue 3 review finished")).toBeVisible();
  await expect(
    queue.getByText("Soft Relay → Sample composer works · Oblique Signals"),
  ).toBeVisible();
  await expect(queue.getByText("Previous-year import")).toBeVisible();
  await expect(queue.getByText("Mode Atlas · Afterglow")).toBeVisible();
  await expect(dryRun).toBeEnabled();
});

test("Queue 3 requires confirmation for live runs and can stop while Flush Mode is active", async ({
  page,
}) => {
  await openCockpit(page);
  const queue = page.getByRole("region", { name: "The queue 3" });
  const run = queue.getByRole("button", { name: "Run", exact: true });
  const stop = queue.getByRole("button", { name: "Stop Queue 3" });
  const directRuns = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === startPath
    )
      directRuns.push(request);
  });
  await queue.getByLabel("Dry run").uncheck();
  const prompt = "Apply the Queue 3 flush to Spotify?";
  await confirmAction(page, run, prompt, false);
  expect(directRuns).toHaveLength(0);
  const launched = queue3Launch(page);
  await confirmAction(page, run, prompt, true);
  const response = await launched;
  expect(new URL(response.url()).searchParams.get("dry_run")).toBe("false");
  const { job_id: jobId } = await response.json();
  await page.getByRole("button", { name: "Force on", exact: true }).click();
  await expect(page.locator("#flushModeState")).toHaveText("Active");
  await expect(stop).toBeEnabled();
  const cancelled = postedTo(page, startPath + "-jobs/" + jobId + "/cancel");
  await stop.click();
  await cancelled;
  await expect(queue.getByText("Sample playlist job cancelled")).toBeVisible();
  await expect(run).toBeDisabled();
  await page.getByRole("button", { name: "Force off", exact: true }).click();
  await expect(run).toBeEnabled();
});
