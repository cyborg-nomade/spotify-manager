import { expect, test } from "@playwright/test";
import {
  confirmAction,
  credentials,
  openCockpit,
  postedTo,
  resetFixture,
} from "./cockpit-fixture.js";

const startPath = "/commands/something-old";

test.beforeEach(async ({ request }) => {
  await resetFixture(request);
});

function oldLaunch(page) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === startPath &&
      response.request().method() === "POST" &&
      response.status() === 202,
  );
}

async function submitOldChoice(page, button, jobPath, choice) {
  const submitted = postedTo(page, jobPath + "/choice");
  await button.click();
  expect((await submitted).postDataJSON()).toEqual({ choice });
}

test("Something Old preserves choice history and reconnects to the exact Last.fm track match", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openCockpit(page);
  const old = page.getByRole("region", {
    name: "Something old, something new",
  });
  const dryRun = old.getByLabel("Dry run");
  await expect(dryRun).toBeChecked();
  const launched = oldLaunch(page);
  await old.getByRole("button", { name: "Run", exact: true }).click();
  const response = await launched;
  expect(new URL(response.url()).searchParams.get("dry_run")).toBe("true");
  const { job_id: jobId } = await response.json();
  const jobPath = startPath + "-jobs/" + jobId;
  await expect(dryRun).toBeDisabled();
  await expect(old.getByText("Golden Oldies")).toBeVisible();
  await expect(old.getByText("1. Vesper Static")).toBeVisible();
  const artist = old.getByRole("button", {
    name: /Vesper Static.*Popularity 42/,
  });
  await submitOldChoice(page, artist, jobPath, "sample-old-artist");

  const lastfm = old.getByRole("button", { name: /Last.fm top tracks/ });
  await expect(
    old.getByText("Previously chose the album Soft Relay"),
  ).toBeVisible();
  await expect(old.getByRole("button", { name: /Album or EP/ })).toContainText(
    "Used twice · Soft Relay",
  );
  await expect(
    old.getByRole("button", { name: /Spotify popular tracks/ }),
  ).toBeVisible();
  await lastfm.focus();
  const poll = await page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === jobPath &&
      response.request().method() === "GET",
  );
  await poll.finished();
  await expect(lastfm).toBeFocused();
  await submitOldChoice(page, lastfm, jobPath, "lastfm_top_tracks");

  const track = old.getByRole("button", { name: /Clear Frequencies/ });
  await expect(track).toHaveAttribute("data-job-id", jobId);
  await page.reload();
  await expect(track).toHaveAttribute(
    "data-request-id",
    "match-sample-track-1",
  );
  await expect(track).toHaveAttribute("data-job-id", jobId);
  const stale = await request.post(jobPath + "/match", {
    ...credentials,
    data: { request_id: "stale-sample-track", choice: "sample-track-1" },
  });
  expect(stale.status()).toBe(409);
  await page.setViewportSize({ width: 320, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  const matched = postedTo(page, jobPath + "/match");
  await track.click();
  expect((await matched).postDataJSON()).toEqual({
    request_id: "match-sample-track-1",
    choice: "sample-track-1",
  });
  await expect(
    old.getByText("Sample Something Old review finished"),
  ).toBeVisible();
  await expect(old.getByText("Tracks that would be added")).toBeVisible();
  await expect(old.getByText("19 Last.fm scrobbles")).toBeVisible();
  await expect(old.getByText("History: 400 scrobbles · 4 new")).toBeVisible();
  await expect(dryRun).toBeEnabled();
});

test("Something Old confirms a live album selection and cancels a later pending track match", async ({
  page,
}) => {
  await openCockpit(page);
  const old = page.getByRole("region", {
    name: "Something old, something new",
  });
  const run = old.getByRole("button", { name: "Run", exact: true });
  const dryRun = old.getByLabel("Dry run");
  const artist = old.getByRole("button", {
    name: /Vesper Static.*Popularity 42/,
  });
  const launches = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === startPath
    )
      launches.push(request);
  });
  await dryRun.uncheck();
  const prompt = "Add the Something Old selection to Spotify?";
  await confirmAction(page, run, prompt, false);
  expect(launches).toHaveLength(0);
  const launched = oldLaunch(page);
  await confirmAction(page, run, prompt, true);
  const response = await launched;
  expect(new URL(response.url()).searchParams.get("dry_run")).toBe("false");
  const { job_id: jobId } = await response.json();
  const jobPath = startPath + "-jobs/" + jobId;
  await submitOldChoice(page, artist, jobPath, "sample-old-artist");
  await submitOldChoice(
    page,
    old.getByRole("button", { name: /Album or EP/ }),
    jobPath,
    "album",
  );
  const release = old.getByRole("button", { name: /Soft Relay/ });
  await expect(release).toContainText("2017-04-21 · Album · 8 tracks · saved");
  await submitOldChoice(page, release, jobPath, "sample-old-album");
  await expect(old.getByText("Tracks added", { exact: true })).toBeVisible();

  await dryRun.check();
  const next = oldLaunch(page);
  await run.click();
  const { job_id: nextId } = await (await next).json();
  const nextPath = startPath + "-jobs/" + nextId;
  await submitOldChoice(page, artist, nextPath, "sample-old-artist");
  await submitOldChoice(
    page,
    old.getByRole("button", { name: /Last.fm top tracks/ }),
    nextPath,
    "lastfm_top_tracks",
  );
  const cancelled = postedTo(page, nextPath + "/cancel");
  await old.getByRole("button", { name: "Cancel routine" }).click();
  await cancelled;
  await expect(old.getByText("Sample playlist job cancelled")).toBeVisible();
  await expect(run).toBeEnabled();
});
