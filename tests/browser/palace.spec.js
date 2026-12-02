import { expect, test } from "@playwright/test";
import {
  confirmAction,
  openCockpit,
  postedTo,
  resetFixture,
} from "./cockpit-fixture.js";

const startPath = "/commands/fill-palace-of-memory";

test.beforeEach(async ({ request }) => {
  await resetFixture(request);
});

function palaceStart(page) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === startPath &&
      response.request().method() === "POST" &&
      response.status() === 202,
  );
}

test("Palace reconnects to an album match and preserves the run-only start reference", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await openCockpit(page);
  const palace = page.getByRole("region", { name: "Palace of memory" });
  const run = palace.getByRole("button", { name: "Run", exact: true });
  const dryRun = palace.getByLabel("Dry run");
  await expect(dryRun).toBeChecked();
  await palace.getByRole("button", { name: "Show cursor controls" }).click();
  await expect(
    palace.getByRole("button", { name: "Hide cursor controls" }),
  ).toHaveAttribute("aria-expanded", "true");
  const reference = palace.getByLabel("Alphabetical start (optional)");
  await reference.fill("  Soft Relay  ");
  const launched = palaceStart(page);
  await run.click();
  const response = await launched;
  expect(Object.fromEntries(new URL(response.url()).searchParams)).toEqual({
    dry_run: "true",
    alphabetical_start: "Soft Relay",
  });
  const { job_id: jobId } = await response.json();
  const jobPath = startPath + "-jobs/" + jobId;
  const match = palace.getByRole("button", { name: /Soft Relay/ });
  await expect(match).toHaveAttribute("data-job-id", jobId);
  await expect(dryRun).toBeDisabled();
  await expect(
    palace.locator('[data-action="setPalaceOfMemoryCursor"]'),
  ).toBeDisabled();
  await page.reload();
  await expect(match).toHaveAttribute("data-request-id", "sample-palace-album");
  await expect(match).toHaveAttribute("data-job-id", jobId);
  await palace.getByRole("button", { name: "Show cursor controls" }).click();
  await expect(reference).toHaveValue("Soft Relay");
  await expect(palace.getByText("Saved albums already current")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );

  const submitted = postedTo(page, jobPath + "/match");
  await match.click();
  expect((await submitted).postDataJSON()).toEqual({
    request_id: "sample-palace-album",
    choice: "sample-palace-release",
  });
  await expect(palace.getByText("Sample Palace review finished")).toBeVisible();
  await expect(
    palace.getByText("Alphabetical cursor (manual): 3 → 4"),
  ).toBeVisible();
  await expect(palace.getByText("Clear Frequencies")).toBeVisible();
  await expect(palace.getByText("Playlist: 8 → 9 tracks")).toBeVisible();
  await expect(run).toBeEnabled();
  await expect(
    palace.getByRole("button", { name: "Set", exact: true }),
  ).toBeEnabled();
});

test("Palace validates the cursor and requires separate confirmation for both actions", async ({
  page,
}) => {
  await openCockpit(page);
  const palace = page.getByRole("region", { name: "Palace of memory" });
  const run = palace.getByRole("button", { name: "Run", exact: true });
  const requests = [];
  page.on("request", (outgoing) => {
    if (
      outgoing.method() === "POST" &&
      new URL(outgoing.url()).pathname === startPath
    )
      requests.push(outgoing);
  });
  await palace.getByLabel("Dry run").uncheck();
  await confirmAction(
    page,
    run,
    "Add the selected album first tracks to Palace of Memory?",
    false,
  );
  expect(requests).toHaveLength(0);

  await palace.getByRole("button", { name: "Show cursor controls" }).click();
  await expect(
    palace.getByRole("button", { name: "Hide cursor controls" }),
  ).toHaveAttribute("aria-expanded", "true");
  const cursor = palace.getByLabel("Set next alphabetical position");
  const set = palace.getByRole("button", { name: "Set", exact: true });
  await cursor.fill("0");
  await set.click();
  await expect(
    page.getByText("Enter a valid 1-based cursor position"),
  ).toBeVisible();
  await expect(cursor).toBeFocused();
  expect(requests).toHaveLength(0);
  await cursor.fill("12");
  const prompt = "Set position 12 as the next alphabetical album?";
  await confirmAction(page, set, prompt, false);
  expect(requests).toHaveLength(0);

  let capture;
  const held = new Promise((resolve) => {
    capture = resolve;
  });
  await page.route(
    (url) => url.pathname === startPath,
    (route) => capture(route),
    { times: 1 },
  );
  const launched = palaceStart(page);
  await confirmAction(page, set, prompt, true);
  const route = await held;
  await expect(
    palace.locator('[data-action="startPalaceOfMemory"]'),
  ).toBeDisabled();
  await expect(
    palace.locator('[data-action="setPalaceOfMemoryCursor"]'),
  ).toBeDisabled();
  await route.continue();
  const response = await launched;
  expect(Object.fromEntries(new URL(response.url()).searchParams)).toEqual({
    dry_run: "false",
    set_alphabetical_cursor: "12",
  });
  await expect(
    palace.getByText("Next alphabetical album · position 12"),
  ).toBeVisible();
  await expect(palace.getByText("Vesper Static - Soft Relay")).toBeVisible();
  await expect(cursor).toHaveValue("12");
  await expect(run).toBeEnabled();
  await expect(set).toBeEnabled();
});
