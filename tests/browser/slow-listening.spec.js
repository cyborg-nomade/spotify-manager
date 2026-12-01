import { expect, test } from "@playwright/test";
import {
  confirmAction,
  credentials,
  openCockpit,
  postedTo,
  resetFixture,
} from "./cockpit-fixture.js";

const startPath = "/commands/flush-slow-listening";

test.beforeEach(async ({ request }) => {
  await resetFixture(request);
});

function slowLaunch(page) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === startPath &&
      response.request().method() === "POST" &&
      response.status() === 202,
  );
}

async function submitSlowChoice(page, button, jobPath, payload) {
  const submitted = postedTo(page, jobPath + "/choice");
  await button.click();
  expect((await submitted).postDataJSON()).toEqual(payload);
}

test("Slow Listening preserves draft release ranks and applies the current album and track decisions", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openCockpit(page);
  const slow = page.getByRole("region", { name: "Slow listening" });
  const dryRun = slow.getByLabel("Dry run");
  await expect(dryRun).toBeChecked();
  const launched = slowLaunch(page);
  await slow.getByRole("button", { name: "Run", exact: true }).click();
  const response = await launched;
  expect(new URL(response.url()).searchParams.get("dry_run")).toBe("true");
  const { job_id: jobId } = await response.json();
  const jobPath = startPath + "-jobs/" + jobId;
  await expect(dryRun).toBeDisabled();
  await page.reload();
  const useOrder = slow.getByRole("button", { name: "Use this order" });
  const first = slow.getByLabel("Order for Soft Relay");
  const second = slow.getByLabel("Order for Oblique Signals");
  await expect(useOrder).toHaveAttribute(
    "data-request-id",
    "sample-slow-order",
  );
  await expect(first).toHaveValue("1");
  await expect(second).toHaveValue("2");

  const submittedOrders = [];
  page.on("request", (outgoing) => {
    if (
      outgoing.method() === "POST" &&
      new URL(outgoing.url()).pathname === jobPath + "/choice"
    )
      submittedOrders.push(outgoing);
  });
  await first.selectOption("2");
  await useOrder.click();
  await expect(
    page.getByText("Use each release position exactly once"),
  ).toBeVisible();
  expect(submittedOrders).toHaveLength(0);
  await second.selectOption("1");
  await first.focus();
  await page.route(
    "**" + jobPath,
    async (route) => {
      const snapshot = await route.fetch();
      const data = await snapshot.json();
      data.detail = "Sample progress has refreshed";
      await route.fulfill({ json: data });
    },
    { times: 1 },
  );
  await expect(slow.getByText("Sample progress has refreshed")).toBeVisible();
  await expect(first).toHaveValue("2");
  await expect(second).toHaveValue("1");
  await expect(first).toBeFocused();
  await submitSlowChoice(page, useOrder, jobPath, {
    choice: "order",
    request_id: "sample-slow-order",
    order: ["sample-oblique", "sample-soft-relay"],
  });
  await expect(
    slow.getByText("After the Signal · Oblique Signals"),
  ).toBeVisible();
  await expect(
    slow.getByRole("button", { name: "Accept album" }),
  ).toBeVisible();
  await expect(
    slow.getByRole("link", { name: "Open in Spotify" }),
  ).toHaveAttribute("href", "https://open.spotify.com/album/sample-oblique");
  await page.setViewportSize({ width: 320, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await submitSlowChoice(
    page,
    slow.getByRole("button", { name: "Skip album" }),
    jobPath,
    {
      choice: "skip_album",
      request_id: "sample-slow-album",
    },
  );
  const addTrack = slow.getByRole("button", { name: "Add track" });
  await expect(addTrack).toHaveAttribute(
    "data-request-id",
    "sample-slow-track",
  );
  const stale = await request.post(jobPath + "/choice", {
    ...credentials,
    data: { choice: "advance", request_id: "sample-slow-album" },
  });
  expect(stale.status()).toBe(409);
  await submitSlowChoice(page, addTrack, jobPath, {
    choice: "advance",
    request_id: "sample-slow-track",
  });
  await expect(
    slow.getByText("Add a replacement artist to the playlist, then continue."),
  ).toBeVisible();
  await submitSlowChoice(
    page,
    slow.getByRole("button", { name: "Continue" }),
    jobPath,
    {
      choice: "continue",
      request_id: "sample-slow-complete",
    },
  );
  await expect(
    slow.getByText("Sample Slow Listening review finished"),
  ).toBeVisible();
  await expect(slow.getByText("Skipped albums: Oblique Signals")).toBeVisible();
  await expect(dryRun).toBeEnabled();
});

test("Slow Listening requires live confirmation and remains available during Flush Mode", async ({
  page,
}) => {
  await openCockpit(page);
  const slow = page.getByRole("region", { name: "Slow listening" });
  const run = slow.getByRole("button", { name: "Run", exact: true });
  await page.getByRole("button", { name: "Force on", exact: true }).click();
  await expect(page.locator("#flushModeState")).toHaveText("Active");
  const directRuns = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === startPath
    )
      directRuns.push(request);
  });
  await slow.getByLabel("Dry run").uncheck();
  const prompt = "Apply the Slow Listening flush to Spotify?";
  await confirmAction(page, run, prompt, false);
  expect(directRuns).toHaveLength(0);
  const launched = slowLaunch(page);
  await confirmAction(page, run, prompt, true);
  const response = await launched;
  expect(new URL(response.url()).searchParams.get("dry_run")).toBe("false");
  const { job_id: jobId } = await response.json();
  const cancel = postedTo(page, startPath + "-jobs/" + jobId + "/cancel");
  await slow.getByRole("button", { name: "Stop Slow Listening" }).click();
  await cancel;
  await expect(slow.getByText("Sample playlist job cancelled")).toBeVisible();
  await expect(run).toBeEnabled();
});
