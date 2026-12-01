import { expect, test } from "@playwright/test";
import {
  confirmAction,
  credentials,
  openCockpit,
  postedTo,
  resetFixture,
} from "./cockpit-fixture.js";

const startPath = "/commands/flush-new-wine";

test.beforeEach(async ({ request }) => {
  await resetFixture(request);
});

function wineLaunch(page) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === startPath &&
      response.request().method() === "POST" &&
      response.status() === 202,
  );
}

async function submitWineChoice(
  page,
  button,
  jobPath,
  choice,
  requestId = null,
) {
  const submitted = postedTo(page, jobPath + "/choice");
  await button.click();
  expect((await submitted).postDataJSON()).toEqual({
    choice,
    request_id: requestId,
  });
}

test("New Wine restores a Cellar proposal and reports a recovery fallback", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openCockpit(page);
  const wine = page.getByRole("region", { name: "New wine from old bottles" });
  const dryRun = wine.getByLabel("Dry run");
  const noDiscovery = wine.getByLabel("No discovery");
  const endpoints = wine.getByLabel("Choose album endpoints");
  const run = wine.getByRole("button", { name: "Run", exact: true });
  await expect(dryRun).toBeChecked();
  await expect(noDiscovery).not.toBeChecked();
  await page.getByRole("button", { name: "Force on", exact: true }).click();
  await expect(page.locator("#flushModeState")).toHaveText("Active");
  await expect(noDiscovery).toBeChecked();
  await expect(noDiscovery).toBeDisabled();
  await endpoints.check();
  const launched = wineLaunch(page);
  await run.click();
  const response = await launched;
  expect(Object.fromEntries(new URL(response.url()).searchParams)).toEqual({
    dry_run: "true",
    no_discovery: "true",
    choose_album_endpoints: "true",
  });
  const { job_id: jobId } = await response.json();
  const jobPath = startPath + "-jobs/" + jobId;
  await expect(wine.getByText("Last canonical track?")).toBeVisible();
  await expect(dryRun).toBeDisabled();
  await expect(endpoints).toBeDisabled();
  await submitWineChoice(
    page,
    wine.getByRole("button", { name: "No, continue" }),
    jobPath,
    "continue",
  );
  await expect(
    wine.getByRole("button", { name: "Finish", exact: true }),
  ).toBeVisible();
  await submitWineChoice(
    page,
    wine.getByRole("button", { name: /Oblique Signals/ }),
    jobPath,
    "sample-next",
  );

  const accept = wine.getByRole("button", { name: "Accept transfer" });
  await expect(accept).toHaveAttribute("data-request-id", "sample-cellar-1");
  await page.reload();
  await expect(accept).toHaveAttribute("data-request-id", "sample-cellar-1");
  await expect(wine.getByText("3 liked tracks · 2 saved albums")).toBeVisible();
  await expect(
    wine.getByRole("link", { name: "Open album in Spotify" }),
  ).toHaveAttribute("href", "https://open.spotify.com/album/sample-current");
  await accept.focus();
  await page.waitForResponse(
    (poll) => new URL(poll.url()).pathname === jobPath,
  );
  await expect(accept).toBeFocused();
  await submitWineChoice(
    page,
    wine.getByRole("button", { name: "Skip this run" }),
    jobPath,
    "skip",
    "sample-cellar-1",
  );
  await expect(accept).toHaveAttribute("data-request-id", "sample-cellar-2");
  const stale = await request.post(jobPath + "/choice", {
    ...credentials,
    data: { choice: "accept", request_id: "sample-cellar-1" },
  });
  expect(stale.status()).toBe(409);
  await expect(accept).toHaveAttribute("data-request-id", "sample-cellar-2");
  await submitWineChoice(page, accept, jobPath, "accept", "sample-cellar-2");

  await expect(wine.getByText("Sample New Wine review finished")).toBeVisible();
  await expect(
    wine.getByText("Soft Relay · Album → Oblique Signals · After the Signal"),
  ).toBeVisible();
  await expect(wine.getByText("advanced · next liked")).toBeVisible();
  await expect(
    wine.getByText(
      "No Discovery turned off: recovery could not fill all 10 tracks.",
    ),
  ).toBeVisible();
  await expect(wine.getByText("7 → 10")).toBeVisible();
  await expect(wine.getByText("1 removed from Wine Cellar")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await expect(noDiscovery).toBeChecked();
  await expect(noDiscovery).toBeDisabled();
  await page.getByRole("button", { name: "Force off", exact: true }).click();
  await expect(noDiscovery).not.toBeChecked();
  await expect(noDiscovery).toBeEnabled();
});

test("New Wine preserves the ordinary option and confirms a live run before it can be stopped", async ({
  page,
}) => {
  await openCockpit(page);
  const wine = page.getByRole("region", { name: "New wine from old bottles" });
  const run = wine.getByRole("button", { name: "Run", exact: true });
  const noDiscovery = wine.getByLabel("No discovery");
  await noDiscovery.check();
  await page.getByRole("button", { name: "Force on", exact: true }).click();
  await expect(noDiscovery).toBeDisabled();
  await page.getByRole("button", { name: "Force off", exact: true }).click();
  await expect(noDiscovery).toBeEnabled();
  await expect(noDiscovery).toBeChecked();
  const directRuns = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === startPath
    )
      directRuns.push(request);
  });
  await wine.getByLabel("Dry run").uncheck();
  const prompt = "Apply the New Wine flush to Spotify?";
  await confirmAction(page, run, prompt, false);
  expect(directRuns).toHaveLength(0);
  const launched = wineLaunch(page);
  await confirmAction(page, run, prompt, true);
  const response = await launched;
  expect(new URL(response.url()).searchParams.get("dry_run")).toBe("false");
  const { job_id: jobId } = await response.json();
  await page.getByRole("button", { name: "Force on", exact: true }).click();
  await expect(page.locator("#flushModeState")).toHaveText("Active");
  const cancel = postedTo(page, startPath + "-jobs/" + jobId + "/cancel");
  await wine.getByRole("button", { name: "Stop New Wine" }).click();
  await cancel;
  await expect(wine.getByText("Sample playlist job cancelled")).toBeVisible();
  await expect(run).toBeEnabled();
});
