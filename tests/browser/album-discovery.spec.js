import { expect, test } from "@playwright/test";
import {
  confirmAction,
  credentials,
  openCockpit,
  postedTo,
  resetFixture,
} from "./cockpit-fixture.js";

test.beforeEach(async ({ request }) => {
  await resetFixture(request);
});

function albumLaunch(page, path) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path &&
      response.request().method() === "POST" &&
      response.status() === 202,
  );
}

test("New Kids retains the ordered migration draft and focus through polling", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openCockpit(page);
  const card = page.getByRole("region", { name: "New kids on the block" });
  const start = "/commands/flush-new-kids";
  const dryRun = card.getByLabel("Dry run");
  await expect(dryRun).toBeChecked();
  const launch = albumLaunch(page, start);
  await card.getByRole("button", { name: "Run", exact: true }).click();
  const response = await launch;
  expect(new URL(response.url()).searchParams.get("dry_run")).toBe("true");
  const { job_id: jobId } = await response.json();
  const jobPath = start + "-jobs/" + jobId;
  const plan = card.locator("[data-new-kids-plan]");
  await expect(plan).toHaveAttribute(
    "data-new-kids-plan",
    "sample-migration-plan",
  );
  await expect(dryRun).toBeDisabled();
  await page.reload();
  await expect(plan).toHaveAttribute(
    "data-new-kids-plan",
    "sample-migration-plan",
  );

  const usePlan = plan.getByRole("button", { name: "Use this plan" });
  const shortPlan = plan.getByLabel("Confirm a shorter plan (1–3 releases)");
  await expect(plan.getByText("Radiant Static", { exact: true })).toBeHidden();
  await plan.getByLabel("Single releases", { exact: true }).check();
  await expect(plan.getByText("Radiant Static", { exact: true })).toBeVisible();
  for (const id of ["sample-current", "sample-next"]) {
    await plan
      .locator('[data-release-id="' + id + '"]')
      .getByRole("button", { name: "Add to plan" })
      .click();
  }
  await shortPlan.check();
  await expect(usePlan).toBeDisabled();
  await plan.getByLabel("Current edition").selectOption("sample-current");
  await expect(usePlan).toBeDisabled();
  await plan
    .getByLabel("I confirm this edition contains the current track")
    .check();
  await plan.getByRole("button", { name: "Move up Oblique Signals" }).click();
  const order = plan
    .getByRole("list", { name: "Listening order" })
    .getByRole("listitem");
  await expect(order.first()).toContainText("Oblique Signals");
  await shortPlan.focus();
  await page.waitForResponse(
    (poll) => new URL(poll.url()).pathname === jobPath,
  );
  await expect(shortPlan).toBeFocused();
  await expect(order.first()).toContainText("Oblique Signals");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );

  await page.route(
    "**" + jobPath + "/choice",
    (route) =>
      route.fulfill({
        status: 409,
        json: { detail: "Sample choice was rejected" },
      }),
    { times: 1 },
  );
  await usePlan.click();
  await expect(page.getByText("Sample choice was rejected")).toBeVisible();
  await expect(usePlan).toBeEnabled();
  await expect(order.first()).toContainText("Oblique Signals");

  const submitted = postedTo(page, jobPath + "/choice");
  await usePlan.click();
  expect((await submitted).postDataJSON()).toEqual({
    choice: "plan_select",
    release_ids: ["sample-next", "sample-current"],
    confirm_short: true,
    request_id: "sample-migration-plan",
    current_release_id: "sample-current",
    confirm_current: true,
  });
  await expect(card.getByText("Sample release review finished")).toBeVisible();
  await expect(card.getByText("Soft Relay → Oblique Signals")).toBeVisible();
  await expect(
    card.getByText("Sample composer works · work 6/40"),
  ).toBeVisible();
  await expect(plan).toBeHidden();
  await expect(dryRun).toBeEnabled();
});

test("Queue 2 confirms live runs, cancels in Flush Mode, and reconnects to an existing choice", async ({
  page,
  request,
}) => {
  await openCockpit(page);
  const card = page.getByRole("region", { name: "The queue 2" });
  const newKids = page.getByRole("region", { name: "New kids on the block" });
  const run = card.getByRole("button", { name: "Run", exact: true });
  const dryRun = card.getByLabel("Dry run");
  const stop = card.getByRole("button", { name: "Stop Queue 2" });
  const start = "/commands/flush-queue-2";
  const prompt = "Apply the Queue 2 flush to Spotify?";
  const launches = [];
  page.on("request", (outgoing) => {
    if (
      new URL(outgoing.url()).pathname === start &&
      outgoing.method() === "POST"
    )
      launches.push(outgoing);
  });
  await expect(dryRun).toBeChecked();
  await dryRun.uncheck();
  await confirmAction(page, run, prompt, false);
  expect(launches).toHaveLength(0);
  const launch = albumLaunch(page, start);
  await confirmAction(page, run, prompt, true);
  const response = await launch;
  expect(new URL(response.url()).searchParams.get("dry_run")).toBe("false");
  const { job_id: jobId } = await response.json();
  await expect(stop).toBeEnabled();
  await page.getByRole("button", { name: "Force on", exact: true }).click();
  await expect(page.locator("#flushModeState")).toHaveText("Active");
  await expect(
    newKids.getByRole("button", { name: "Run", exact: true }),
  ).toBeEnabled();
  const cancellation = postedTo(page, start + "-jobs/" + jobId + "/cancel");
  await stop.click();
  await cancellation;
  await expect(card.getByText("Sample playlist job cancelled")).toBeVisible();
  await expect(run).toBeDisabled();
  await page.getByRole("button", { name: "Force off", exact: true }).click();
  await expect(run).toBeEnabled();

  const existing = await request.post(start + "?dry_run=true", credentials);
  expect(existing.status()).toBe(202);
  const { job_id: existingId } = await existing.json();
  const candidate = card.getByRole("button", { name: /Oblique Signals/ });
  await dryRun.check();
  await run.click();
  await expect(candidate).toBeVisible();
  await expect(page.getByText("Reconnected to Queue 2 flush")).toBeVisible();
  const choice = postedTo(page, start + "-jobs/" + existingId + "/choice");
  await candidate.click();
  expect((await choice).postDataJSON()).toEqual({ choice: "sample-next" });
  await expect(card.getByText("Sample release review finished")).toBeVisible();
  await expect(candidate).toBeHidden();
  await expect(run).toBeEnabled();
});
