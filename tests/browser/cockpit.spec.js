import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import {
  confirmAction,
  credentials,
  openCockpit,
  postedTo,
  resetFixture,
  submitPassword,
} from "./cockpit-fixture.js";

test.beforeEach(async ({ request }) => {
  await resetFixture(request);
});

test("the password gate protects cockpit data and remembers only the selected tab session", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator("#gate")).toBeVisible();
  await expect(page.locator("#app")).toBeHidden();
  expect((await page.request.get("/library-mirrors/status")).status()).toBe(
    401,
  );
  expect((await page.request.get("/scrobble-history/download")).status()).toBe(
    401,
  );
  await submitPassword(page, "wrong-password");
  await expect(page.getByText("Wrong password")).toBeVisible();
  await expect(page.locator("#gate")).toBeVisible();

  const password = page.getByLabel("App password");
  await password.fill(credentials.headers["X-App-Password"]);
  await password.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Cockpit", exact: true }),
  ).toBeFocused();
  await expect(page.getByText("4 / 4 sources available")).toBeVisible();
  await page.reload();
  await expect(page.getByText("4 / 4 sources available")).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(password).toBeFocused();
  await expect(page.locator("#gate")).toBeVisible();
  await page.reload();
  await expect(page.locator("#gate")).toBeVisible();

  await page.getByLabel("Keep me signed in on this device").uncheck();
  await submitPassword(page, credentials.headers["X-App-Password"]);
  await expect(page.getByText("4 / 4 sources available")).toBeVisible();
  await page.reload();
  await expect(page.locator("#app")).toBeHidden();
});

test("Dead Air keeps its navigation and panels aligned across viewport sizes", async ({
  page,
}) => {
  await openCockpit(page);
  const navigation = page.getByRole("navigation", { name: "Spotify Manager" });
  await expect(
    navigation.getByRole("link", { name: "Cockpit" }),
  ).toHaveAttribute("aria-current", "page");
  await expect(
    navigation.getByRole("link", { name: "Listening Explorer" }),
  ).toHaveAttribute("href", "/lastfm");
  await expect(
    navigation.getByRole("button", { name: "Genre Reveal" }),
  ).toBeEnabled();
  await expect(
    page.getByRole("heading", { name: "Data signal board" }),
  ).toBeVisible();
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  const headingStyles = await page
    .locator("#cockpitMain h2, #stateDialog h2")
    .evaluateAll((headings) => {
      const styles = headings.map((heading) => {
        const { fontSize, textAlign, textTransform } =
          getComputedStyle(heading);
        return `${fontSize} ${textAlign} ${textTransform}`;
      });
      return [...new Set(styles)];
    });
  expect(headingStyles).toEqual(["15px start lowercase"]);
  const library = page.getByRole("region", { name: "Library instruments" });
  const discographies = page.locator("#discographyCard");
  const discovery = page.getByRole("region", { name: "Discovery tracks" });
  for (const width of [1440, 1024, 768, 600, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    const layout = await navigation.evaluate((bar) => {
      const rows = Array.from(bar.children, (item) => {
        const { top, height } = item.getBoundingClientRect();
        return Math.round(top + height / 2);
      });
      return {
        rows: new Set(rows).size,
        fits: bar.scrollWidth === bar.clientWidth,
      };
    });
    expect(layout, `navigation at ${width}px`).toEqual({ rows: 1, fits: true });
    const libraryBox = await library.boundingBox();
    const discographiesBox = await discographies.boundingBox();
    const discoveryBox = await discovery.boundingBox();
    expect(libraryBox.x).toBe(discographiesBox.x);
    expect(libraryBox.width).toBe(discographiesBox.width);
    expect(libraryBox.y).toBeGreaterThan(
      discographiesBox.y + discographiesBox.height,
    );
    if (width >= 1024) {
      expect(libraryBox.x).toBeGreaterThan(discoveryBox.x + discoveryBox.width);
      expect(libraryBox.y + libraryBox.height).toBeCloseTo(
        discoveryBox.y + discoveryBox.height,
        0,
      );
    } else {
      expect(libraryBox.x).toBe(discoveryBox.x);
      expect(libraryBox.width).toBe(discoveryBox.width);
    }
    await expect(
      page.getByRole("button", { name: "Download", exact: true }),
    ).toBeVisible();
  }
});

test("desktop cockpit columns stay aligned when annual progress expands", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openCockpit(page);
  const columns = page.locator(".cockpit-column");
  const initialLayout = await columns.evaluateAll((panels) =>
    panels.map((panel) => {
      const cards = Array.from(panel.children, (card) =>
        card.getBoundingClientRect(),
      );
      return {
        top: cards[0].top,
        gaps: cards
          .slice(1)
          .map((card, index) => card.top - cards[index].bottom),
        rowGap: parseFloat(getComputedStyle(panel).rowGap),
      };
    }),
  );
  expect(initialLayout).toHaveLength(2);
  expect(initialLayout[0].top).toBe(initialLayout[1].top);
  for (const { gaps, rowGap } of initialLayout) {
    for (const gap of gaps) expect(gap).toBeCloseTo(rowGap);
  }

  const sourceActions = await page
    .locator(".signal-file-command .analysis-actions")
    .evaluateAll((groups) =>
      groups.map((group) => group.getBoundingClientRect().left),
    );
  expect(new Set(sourceActions).size).toBe(1);
  const instrumentFields = await page
    .locator(".lookup-grid .panel-strip")
    .evaluateAll((strips) =>
      strips.map((strip) => {
        const heading = strip.querySelector("h2").getBoundingClientRect();
        const field = strip
          .querySelector('input[type="text"]')
          .getBoundingClientRect();
        return {
          x: field.x,
          y: field.y,
          inline: heading.right <= field.left && heading.bottom > field.top,
        };
      }),
    );
  expect(instrumentFields.every((field) => field.inline)).toBe(true);
  expect(new Set(instrumentFields.map((field) => field.x)).size).toBe(1);
  expect(instrumentFields).toHaveLength(3);
  expect(instrumentFields[0].y).toBeLessThan(instrumentFields[1].y);
  expect(instrumentFields[1].y).toBeLessThan(instrumentFields[2].y);

  const recovery = page.locator(".recovery-module");
  const initialRecovery = await recovery.boundingBox();
  const discovery = page.getByRole("region", { name: "Discovery tracks" });
  const library = page.getByRole("region", { name: "Library instruments" });
  const initialDiscovery = await discovery.boundingBox();
  const annual = page.getByRole("region", { name: "New Year's Routines" });
  await annual.getByRole("button", { name: "Run", exact: true }).click();
  await expect(annual.getByText("Choose a Spotify album")).toBeVisible();
  expect((await recovery.boundingBox()).y).toBeGreaterThan(initialRecovery.y);
  const expandedDiscovery = await discovery.boundingBox();
  const expandedLibrary = await library.boundingBox();
  expect(expandedDiscovery.y + expandedDiscovery.height).toBeGreaterThan(
    initialDiscovery.y + initialDiscovery.height,
  );
  expect(expandedLibrary.y + expandedLibrary.height).toBeCloseTo(
    expandedDiscovery.y + expandedDiscovery.height,
    0,
  );
});

test.describe("touch controls", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("terminal buttons toggle their logs on touch even when the pointer stays over them", async ({
    page,
  }) => {
    await openCockpit(page);
    expect(await page.evaluate(() => matchMedia("(hover: none)").matches)).toBe(
      true,
    );
    for (const [selector, action] of [
      ['[data-mirror-resource="albums"]', "Sync"],
      ["#foundArtCard", "Run"],
    ]) {
      const panel = page.locator(selector);
      await panel.getByRole("button", { name: action, exact: true }).tap();
      const terminal = panel.locator(".terminal-trigger");
      const log = panel.getByRole("log", { includeHidden: true });
      await expect(log).toHaveCount(1);
      await terminal.hover();
      await expect(log).toBeHidden();
      await expect(terminal).toHaveAttribute("aria-pressed", "false");

      await terminal.tap();
      await expect(terminal).toHaveAttribute("aria-pressed", "true");
      await expect(log).toBeVisible();
      await page.mouse.move(0, 0);
      await expect(log).toBeVisible();

      await terminal.tap();
      await terminal.hover();
      await expect(terminal).toHaveAttribute("aria-pressed", "false");
      await expect(log).toBeHidden();
    }
  });

  test("slim touch controls stay usable when an active sync is resized", async ({
    page,
  }) => {
    await openCockpit(page);
    const albums = page.locator('[data-mirror-resource="albums"]');
    const sync = albums.getByRole("button", { name: "Sync", exact: true });
    const dimensions = await sync.evaluate((button) => {
      const { width, height } = button.getBoundingClientRect();
      const { top, bottom } = getComputedStyle(button, "::before");
      return {
        width,
        height,
        face: height - parseFloat(top) - parseFloat(bottom),
      };
    });
    expect(dimensions.width).toBeGreaterThanOrEqual(44);
    expect(dimensions.height).toBeGreaterThanOrEqual(44);
    expect(dimensions.face).toBeLessThanOrEqual(28);
    await sync.tap({ position: { x: 22, y: 4 } });
    await expect(albums.getByText("84 / 120")).toBeVisible();
    for (const width of [320, 1024]) {
      await page.setViewportSize({ width, height: 844 });
      const clippedControls = await page
        .locator(".panel-strip, .mode-switch, .signal-file-command")
        .evaluateAll((controls) =>
          controls
            .filter(
              ({ clientWidth, scrollWidth }) => scrollWidth > clientWidth + 1,
            )
            .map((control) => control.textContent.trim()),
        );
      expect(clippedControls, `controls at ${width}px`).toEqual([]);
      await expect(albums.getByRole("button", { name: "Stop" })).toBeVisible();
    }
  });
});

test("the desktop terminal can preview a log on hover and pin it with a click", async ({
  page,
}) => {
  await openCockpit(page);
  expect(
    await page.evaluate(
      () => matchMedia("(hover: hover) and (pointer: fine)").matches,
    ),
  ).toBe(true);
  const albums = page.locator('[data-mirror-resource="albums"]');
  await albums.getByRole("button", { name: "Sync", exact: true }).click();
  const terminal = albums.locator(".terminal-trigger");
  const log = albums.getByRole("log", { includeHidden: true });
  await expect(log).toHaveCount(1);
  await expect(log).toBeHidden();
  await terminal.hover();
  await expect(log).toBeVisible();
  await expect(terminal).toHaveAttribute("aria-pressed", "false");
  await page.mouse.move(0, 0);
  await expect(log).toBeHidden();
  await terminal.click();
  await page.mouse.move(0, 0);
  await expect(terminal).toHaveAttribute("aria-pressed", "true");
  await expect(log).toBeVisible();
});

test("the password gate stays locked when the server is unreachable", async ({
  page,
}) => {
  await page.route("**/auth/check", (route) => route.abort());
  await page.goto("/");
  await submitPassword(page, credentials.headers["X-App-Password"]);
  await expect(
    page.getByRole("status").filter({ hasText: "Network error" }),
  ).toBeVisible();
  await expect(page.locator("#app")).toBeHidden();
});

test("a Full mirror sync reconnects after reload and can be stopped", async ({
  page,
}) => {
  await openCockpit(page);
  const albums = page.locator('[data-mirror-resource="albums"]');
  const recent = albums.getByRole("button", { name: "Recent" });
  const full = albums.getByRole("button", { name: "Full" });
  await expect(recent).toHaveAttribute("aria-pressed", "true");
  await full.click();
  const launch = postedTo(page, "/commands/refresh-library-mirrors/albums");
  await albums.getByRole("button", { name: "Sync", exact: true }).click();
  const request = await launch;
  expect(new URL(request.url()).searchParams.toString()).toBe(
    "full_rebuild=true",
  );
  expect(await request.headerValue("x-app-password")).toBe(
    credentials.headers["X-App-Password"],
  );
  await expect(full).toBeDisabled();
  await expect(albums.getByText("84 / 120")).toBeVisible();

  const job = "/commands/library-analysis-jobs/sample-mirror-albums-1";
  const reconnected = page.waitForResponse(
    (response) => new URL(response.url()).pathname === job && response.ok(),
  );
  await page.reload();
  await reconnected;
  await expect(full).toHaveAttribute("aria-pressed", "true");
  await expect(recent).toBeDisabled();
  const cancel = postedTo(page, job + "/cancel");
  await albums.getByTitle("Stop refresh", { exact: true }).click();
  await cancel;
  await expect(
    albums.getByText("Sample library refresh cancelled"),
  ).toBeVisible();
  await expect(
    albums.getByRole("button", { name: "Sync", exact: true }),
  ).toBeEnabled();
  await expect(full).toBeEnabled();
});

test("a mobile job recovers from an interrupted poll and shows its final report on return", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    let visibility = "visible";
    Object.defineProperty(document, "visibilityState", {
      get: () => visibility,
    });
    window.setReviewVisibility = (value) => {
      visibility = value;
      document.dispatchEvent(new Event("visibilitychange"));
    };
  });
  await page.clock.install();
  await openCockpit(page);
  const albums = page.locator('[data-mirror-resource="albums"]');
  const job = "/commands/library-analysis-jobs/sample-mirror-albums-1";
  let state = "running";
  let polls = 0;
  let releaseStalledPoll;
  const stalledPoll = new Promise((resolve) => {
    releaseStalledPoll = resolve;
  });
  await page.route(`**${job}`, async (route) => {
    polls += 1;
    if (state === "unreachable") {
      await route.abort("connectionreset");
      return;
    }
    if (state === "stalled") {
      await stalledPoll;
      await route.abort("connectionreset").catch(() => {});
      return;
    }
    const response = await route.fetch();
    const result = await response.json();
    if (state === "finished") {
      result.status = "completed";
      result.detail = "Sample library refresh finished in the background";
    }
    await route.fulfill({ response, json: result });
  });
  const polled = page.waitForResponse(
    (response) => new URL(response.url()).pathname === job && response.ok(),
  );
  await albums.getByRole("button", { name: "Sync", exact: true }).click();
  await polled;
  state = "unreachable";
  await page.clock.runFor(2000);
  await expect(albums.getByRole("status")).toHaveText(
    "Reconnecting to job progress…",
  );
  await expect(albums.getByText("84 / 120")).toBeVisible();
  await expect(albums.getByRole("button", { name: "Recent" })).toBeDisabled();

  state = "stalled";
  const pendingRequest = page.waitForRequest(
    (request) => new URL(request.url()).pathname === job,
  );
  await page.clock.runFor(2000);
  await pendingRequest;
  await page.evaluate(() => window.setReviewVisibility("hidden"));
  const pausedPolls = polls;
  state = "finished";
  await page.clock.runFor(18000);
  expect(polls).toBe(pausedPolls);
  await page.evaluate(() => window.setReviewVisibility("visible"));
  await expect(
    albums.getByText("Sample library refresh finished in the background"),
  ).toBeVisible();
  await expect(albums.getByRole("status")).toHaveCount(0);
  await expect(
    albums.getByRole("button", { name: "Sync", exact: true }),
  ).toBeEnabled();
  releaseStalledPoll();
  await page.clock.runFor(3000);
  expect(polls).toBe(pausedPolls + 1);
});

test("a mobile reload retrieves the report even after the job leaves the active list", async ({
  page,
}) => {
  await openCockpit(page);
  const albums = page.locator('[data-mirror-resource="albums"]');
  const job = "/commands/library-analysis-jobs/sample-mirror-albums-1";
  const polled = page.waitForResponse(
    (response) => new URL(response.url()).pathname === job && response.ok(),
  );
  await albums.getByRole("button", { name: "Sync", exact: true }).click();
  await polled;
  await page.route("**/commands/library-analysis-jobs", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route(`**${job}`, async (route) => {
    const response = await route.fetch();
    const result = await response.json();
    result.status = "completed";
    result.detail = "Sample library report restored after reload";
    await route.fulfill({ response, json: result });
  });
  await page.reload();
  await expect(
    albums.getByText("Sample library report restored after reload"),
  ).toBeVisible();
  await expect(
    albums.getByRole("button", { name: "Sync", exact: true }),
  ).toBeEnabled();
});

test("mirror rows reconnect to independent syncs and only stop the selected one", async ({
  page,
}) => {
  const jobs = "/commands/library-analysis-jobs";
  const refresh = "/commands/refresh-library-mirrors";
  const initial = page.waitForResponse(
    (response) => new URL(response.url()).pathname === jobs && response.ok(),
  );
  await openCockpit(page);
  await initial;
  const albums = page.locator('[data-mirror-resource="albums"]');
  const tracks = page.locator('[data-mirror-resource="tracks"]');
  const artists = page.locator('[data-mirror-resource="artists"]');
  const albumsLaunched = postedTo(page, refresh + "/albums");
  await albums.getByRole("button", { name: "Sync", exact: true }).click();
  const albumsRequest = await albumsLaunched;
  expect(new URL(albumsRequest.url()).search).toBe("");
  const { job_id: albumJob } = await (await albumsRequest.response()).json();
  await expect(albums.getByText("84 / 120")).toBeVisible();

  const tracksJob = await page.request.post(
    refresh + "/tracks?full_rebuild=true",
    credentials,
  );
  expect(tracksJob.ok()).toBe(true);
  const { job_id: trackJob } = await tracksJob.json();
  const conflict = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === refresh + "/tracks" &&
      response.status() === 409,
  );
  await tracks.getByRole("button", { name: "Sync", exact: true }).click();
  await conflict;
  await expect(tracks.getByRole("button", { name: "Full" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(tracks.getByText("84 / 120")).toBeVisible();

  await page.reload();
  await expect(albums.getByRole("button", { name: "Recent" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(albums.getByRole("button", { name: "Recent" })).toBeDisabled();
  await expect(tracks.getByRole("button", { name: "Full" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(tracks.getByRole("button", { name: "Full" })).toBeDisabled();
  await expect(
    artists.getByRole("button", { name: "Sync", exact: true }),
  ).toBeEnabled();

  const stoppedTracks = postedTo(page, `${jobs}/${trackJob}/cancel`);
  await tracks.getByTitle("Stop refresh", { exact: true }).click();
  await stoppedTracks;
  await expect(
    tracks.getByText("Sample library refresh cancelled"),
  ).toBeVisible();
  await expect(tracks.getByRole("button", { name: "Full" })).toBeEnabled();
  await expect(albums.getByRole("button", { name: "Recent" })).toBeDisabled();

  const stoppedAlbums = postedTo(page, `${jobs}/${albumJob}/cancel`);
  await albums.getByTitle("Stop refresh", { exact: true }).click();
  await stoppedAlbums;
  await expect(
    albums.getByText("Sample library refresh cancelled"),
  ).toBeVisible();
});

test("the Last.fm row refreshes, downloads a history attachment, and opens Explorer", async ({
  page,
}) => {
  await openCockpit(page);
  const history = page.locator("#scrobbleHistoryCard");
  await expect(history.getByRole("button", { name: "Recent" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const refresh = postedTo(page, "/commands/update-scrobble-history");
  const sourceStatus = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/library-mirrors/status" &&
      response.ok(),
  );
  await history.getByRole("button", { name: "Sync", exact: true }).click();
  const parameters = new URL((await refresh).url()).searchParams;
  expect(Object.fromEntries(parameters)).toEqual({
    dry_run: "false",
    full_rebuild: "false",
  });
  await expect(history.getByText("Sample history refreshed")).toBeVisible();
  await expect(
    history.getByText(/Existing export: 781 scrobbles/),
  ).toBeVisible();
  await sourceStatus;
  const attachment = page.waitForEvent("download");
  await history.getByRole("button", { name: "Download" }).click();
  const downloaded = await attachment;
  expect(downloaded.suggestedFilename()).toBe("lastfmstats-man-et-arms.json");
  const content = JSON.parse(await readFile(await downloaded.path(), "utf8"));
  expect(content.username).toBe("fixture");
  expect(content.scrobbles).toHaveLength(781);
  await history
    .getByRole("link", { name: "Open Last.fm Listening Explorer" })
    .click();
  await expect(page).toHaveURL(/\/lastfm$/);
  await expect(
    page.getByRole("button", { name: "Unlock explorer" }),
  ).toBeVisible();
});

test("a Full Last.fm refresh reconnects after reload and can be stopped", async ({
  page,
}) => {
  await openCockpit(page);
  const history = page.locator("#scrobbleHistoryCard");
  const recent = history.getByRole("button", { name: "Recent" });
  const full = history.getByRole("button", { name: "Full" });
  const sync = history.getByRole("button", { name: "Sync", exact: true });
  const start = "/commands/update-scrobble-history";
  await full.click();
  const launch = postedTo(page, start);
  await sync.click();
  const request = await launch;
  expect(Object.fromEntries(new URL(request.url()).searchParams)).toEqual({
    dry_run: "false",
    full_rebuild: "true",
  });
  await expect(
    history.getByText("Rebuilding sample scrobble history"),
  ).toBeVisible();
  await expect(recent).toBeDisabled();
  await expect(full).toBeDisabled();

  const { job_id: jobId } = await (await request.response()).json();
  const job = start + "-jobs/" + jobId;
  const reconnected = page.waitForResponse(
    (response) => new URL(response.url()).pathname === job && response.ok(),
  );
  await page.reload();
  await reconnected;
  await expect(full).toHaveAttribute("aria-pressed", "true");
  await expect(full).toBeDisabled();
  await expect(recent).toBeDisabled();
  await expect(history.getByRole("button", { name: "Download" })).toBeEnabled();

  const cancel = postedTo(page, job + "/cancel");
  await history.getByTitle("Stop history refresh", { exact: true }).click();
  await cancel;
  await expect(
    history.getByText("Sample playlist job cancelled"),
  ).toBeVisible();
  await expect(sync).toBeEnabled();
  await expect(recent).toBeEnabled();
  await expect(full).toBeEnabled();
  await expect(full).toHaveAttribute("aria-pressed", "true");
});

test("Blast starts in Count dry-run mode and can reconnect to a concurrent Cap run", async ({
  page,
}) => {
  await openCockpit(page);
  const blast = page.locator("#blastCard");
  const run = blast.getByRole("button", { name: "Run", exact: true });
  await expect(blast.getByLabel("Tracks to process")).toHaveValue("10");
  await expect(
    blast.getByLabel("Dry run", { exact: true }).first(),
  ).toBeChecked();
  const start = "/commands/blast-from-the-past";
  const launch = postedTo(page, start);
  await run.click();
  expect(
    Object.fromEntries(new URL((await launch).url()).searchParams),
  ).toEqual({
    count: "10",
    dry_run: "true",
  });
  await expect(
    blast.getByText("Reviewing sample listening history for 10 tracks"),
  ).toBeVisible();
  await blast
    .getByRole("button", { name: "Stop A blast from the past" })
    .click();
  await expect(run).toBeEnabled();

  await blast.getByRole("button", { name: "Cap", exact: true }).click();
  await blast.getByLabel("Maximum playlist length").fill("24");
  const active = await page.request.post(
    start + "?dry_run=true&max_playlist_length=24",
    credentials,
  );
  expect(active.ok()).toBe(true);
  const { job_id: jobId } = await active.json();
  const conflict = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === start && response.status() === 409,
  );
  const reconnected = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === start + "-jobs/" + jobId &&
      response.ok(),
  );
  await run.click();
  const conflictRequest = (await conflict).request();
  expect(
    Object.fromEntries(new URL(conflictRequest.url()).searchParams),
  ).toEqual({
    max_playlist_length: "24",
    dry_run: "true",
  });
  await reconnected;
  await expect(
    blast.getByText(/Reviewing sample listening history for cap of 24/),
  ).toBeVisible();
});

test("Recovery confirms live Blast, keeps a pending match focused, and reconnects independent jobs", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openCockpit(page);
  const blast = page.locator("#blastCard");
  const blastRun = blast.getByRole("button", { name: "Run", exact: true });
  const start = "/commands/blast-from-the-past";
  const confirmation =
    "Run A blast from the past and add tracks to its Spotify playlist?";
  const launches = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === start
    ) {
      launches.push(request.postData());
    }
  });
  await blast.getByLabel("Dry run", { exact: true }).first().uncheck();
  await confirmAction(page, blastRun, confirmation, false);
  expect(launches).toHaveLength(0);
  const launched = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === start && response.status() === 200,
  );
  await confirmAction(page, blastRun, confirmation, true);
  const launch = await launched;
  expect(new URL(launch.url()).searchParams.get("dry_run")).toBe("false");
  const job = await launch.json();
  const jobPath = start + "-jobs/" + job.job_id;
  const choicePath = jobPath + "/choice";
  const option = blast.getByRole("button", { name: /Clear Frequencies/ });
  await expect(option).toBeVisible();

  await blast.getByRole("button", { name: "Artists", exact: true }).click();
  const artistProgress = page.getByRole("region", {
    name: "Dormant artist recovery progress",
  });
  await expect(
    artistProgress.getByText("Reviewing sample dormant artists"),
  ).toBeVisible();
  const nextPoll = page.waitForResponse(
    (response) => new URL(response.url()).pathname === jobPath && response.ok(),
  );
  await option.focus();
  await nextPoll;
  await expect(option).toBeFocused();

  await page.route("**" + jobPath, (route) => route.fulfill({ json: job }));
  const earlierChoice = await page.request.post(choicePath, {
    ...credentials,
    data: { request_id: "match-sample-track-1", choice: "sample-track-1" },
  });
  expect(earlierChoice.ok()).toBe(true);
  const stale = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === choicePath &&
      response.status() === 409,
  );
  await option.click();
  await stale;
  await expect(
    page.getByText("That sample track choice is no longer active."),
  ).toBeVisible();
  await page.unroute("**" + jobPath);
  const next = blast.getByRole("button", { name: /After the Signal/ });
  await expect(next).toBeVisible();
  const chosen = postedTo(page, choicePath);
  await next.click();
  expect((await chosen).postDataJSON()).toEqual({
    request_id: "match-sample-track-2",
    choice: "sample-track-2",
  });
  await expect(
    blast.getByText("Sample track matching completed"),
  ).toBeVisible();

  const daily = page.locator("#dailyMindRadioCard");
  await daily.getByRole("button", { name: "Run", exact: true }).click();
  await expect(daily.getByText("No scrobbles: 2022-10-31")).toBeVisible();
  await page.reload();
  await expect(
    artistProgress.getByText("Reviewing sample dormant artists"),
  ).toBeVisible();
  await expect(daily.getByText("No scrobbles: 2022-10-31")).toBeVisible();
  await blast
    .getByRole("button", { name: "Stop dormant-artist recovery" })
    .click();
  await expect(
    artistProgress.getByText("Sample playlist job cancelled"),
  ).toBeVisible();
  await daily.getByRole("button", { name: "Stop Daily Mind Radio" }).click();
  await expect(daily.getByText("Sample playlist job cancelled")).toBeVisible();
});

test("Found Art validates and restores a dry run, then applies the exact sample match", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openCockpit(page);
  const foundArt = page.getByRole("region", { name: "Found Art", exact: true });
  const run = foundArt.getByRole("button", { name: "Run", exact: true });
  const count = foundArt.getByLabel("Tracks to add");
  const dryRun = foundArt.getByLabel("Dry run", { exact: true });
  const start = "/commands/found-art";
  await expect(count).toHaveValue("20");
  await expect(dryRun).toBeChecked();
  await count.fill("0");
  await run.click();
  await expect(count).toBeFocused();
  await expect(page.getByText("Enter a positive whole number")).toBeVisible();

  await count.fill("8");
  const launched = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === start && response.status() === 202,
  );
  await run.click();
  const response = await launched;
  expect(Object.fromEntries(new URL(response.url()).searchParams)).toEqual({
    count: "8",
    dry_run: "true",
  });
  const { job_id: jobId } = await response.json();
  const candidate = foundArt.getByRole("button", { name: /Clear Frequencies/ });
  await expect(candidate).toHaveAttribute("data-job-id", jobId);
  await expect(dryRun).toBeDisabled();
  await page.reload();
  await expect(candidate).toHaveAttribute("data-job-id", jobId);
  await expect(candidate).toHaveAttribute(
    "data-request-id",
    "match-sample-track-1",
  );

  const matched = postedTo(page, start + "-jobs/" + jobId + "/match");
  await candidate.click();
  expect((await matched).postDataJSON()).toEqual({
    request_id: "match-sample-track-1",
    choice: "sample-track-1",
  });
  await expect(
    foundArt.getByText("Sample Found Art review finished"),
  ).toBeVisible();
  await expect(foundArt.locator(".blast-action")).toHaveText("would add");
  await expect(foundArt.getByText(/97% Spotify match/)).toBeVisible();
  await expect(dryRun).toBeEnabled();
});

test("Flush Mode pauses in the background and gates starts until a fresh status arrives", async ({
  page,
}) => {
  await page.addInitScript(() => {
    let visibility = "visible";
    Object.defineProperty(document, "visibilityState", {
      get: () => visibility,
    });
    window.setFlushReviewVisibility = (value) => {
      visibility = value;
      document.dispatchEvent(new Event("visibilitychange"));
    };
  });
  await page.clock.install();
  await openCockpit(page);
  const status = page.locator("#flushModeState");
  await expect(status).toHaveText("Normal");
  const discoveryStarts = page.locator('[data-action="openGenreReveal"]');
  await expect(discoveryStarts.nth(0)).toBeEnabled();
  await expect(discoveryStarts.nth(1)).toBeEnabled();

  let backgroundReads = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/flush-mode") backgroundReads += 1;
  });
  await page.evaluate(() => window.setFlushReviewVisibility("hidden"));
  const changed = await page.request.put("/flush-mode/control", {
    ...credentials,
    data: { control: "on" },
  });
  expect(changed.ok()).toBe(true);
  await page.clock.runFor(15000);
  expect(backgroundReads).toBe(0);

  let releaseRead;
  const held = new Promise((resolve) => {
    releaseRead = resolve;
  });
  await page.route(
    "**/flush-mode",
    async (route) => {
      await held;
      await route.continue();
    },
    { times: 1 },
  );
  const refreshing = page.waitForRequest(
    (request) => new URL(request.url()).pathname === "/flush-mode",
    { timeout: 2000 },
  );
  await page.evaluate(() => window.setFlushReviewVisibility("visible"));
  await refreshing;
  await expect(status).toHaveText("Checking…");
  await expect(discoveryStarts.nth(0)).toBeDisabled();
  await expect(discoveryStarts.nth(1)).toBeDisabled();
  releaseRead();
  await expect(status).toHaveText("Active");
  await expect(discoveryStarts.nth(0)).toBeDisabled();
  await expect(discoveryStarts.nth(1)).toBeDisabled();
  expect(backgroundReads).toBe(1);
});

test("Flush Mode cancels a pending status read when saving a manual override", async ({
  page,
}) => {
  await page.clock.install();
  await openCockpit(page);
  const status = page.locator("#flushModeState");
  await expect(status).toHaveText("Normal");
  let releaseRead;
  const heldRead = new Promise((resolve) => {
    releaseRead = resolve;
  });
  await page.route("**/flush-mode", async (route) => {
    await heldRead;
    await route.continue().catch(() => {});
  });
  const previousRead = page.waitForRequest(
    (request) => new URL(request.url()).pathname === "/flush-mode",
  );
  await page.clock.runFor(5100);
  const previous = await previousRead;
  const cancelled = page.waitForEvent("requestfailed", {
    predicate: (request) => request === previous,
  });

  let releaseOverride;
  const held = new Promise((resolve) => {
    releaseOverride = resolve;
  });
  await page.route("**/flush-mode/control", async (route) => {
    await held;
    await route.continue();
  });
  const outgoing = page.waitForRequest(
    (request) =>
      new URL(request.url()).pathname === "/flush-mode/control" &&
      request.method() === "PUT",
  );
  await page.getByRole("button", { name: "Force on", exact: true }).click();
  expect((await outgoing).postDataJSON()).toEqual({ control: "on" });
  await cancelled;
  await expect(page.getByRole("button", { name: "Check now" })).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Force off", exact: true }),
  ).toBeDisabled();
  releaseOverride();
  await expect(status).toHaveText("Active");
  releaseRead();

  const checked = postedTo(page, "/flush-mode/check");
  await page.getByRole("button", { name: "Check now" }).click();
  await checked;
  await expect(status).toHaveText("Active");
  await expect(
    page.getByRole("button", { name: "Force on", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("Found Art confirms live runs and stays cancellable when Flush Mode becomes active", async ({
  page,
}) => {
  await openCockpit(page);
  const foundArt = page.getByRole("region", { name: "Found Art", exact: true });
  const run = foundArt.getByRole("button", { name: "Run", exact: true });
  const stop = foundArt.getByRole("button", { name: "Stop Found Art" });
  const start = "/commands/found-art";
  const prompt = "Run Found Art and add tracks to its Spotify playlist?";
  const launches = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === start
    ) {
      launches.push(request.url());
    }
  });
  await foundArt.getByLabel("Dry run", { exact: true }).uncheck();
  await confirmAction(page, run, prompt, false);
  expect(launches).toHaveLength(0);
  const launched = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === start && response.status() === 202,
  );
  await confirmAction(page, run, prompt, true);
  const response = await launched;
  expect(new URL(response.url()).searchParams.get("dry_run")).toBe("false");
  const { job_id: jobId } = await response.json();
  await expect(stop).toBeEnabled();

  await page.getByRole("button", { name: "Force on", exact: true }).click();
  await expect(page.locator("#flushModeState")).toHaveText("Active");
  await expect(
    page.getByRole("navigation").getByRole("button", { name: "Genre Reveal" }),
  ).toBeDisabled();
  await expect(
    foundArt.getByRole("button", { name: /Starting|Running/ }),
  ).toBeDisabled();
  const cancelled = postedTo(page, start + "-jobs/" + jobId + "/cancel");
  await stop.click();
  await cancelled;
  await expect(
    foundArt.getByText("Sample playlist job cancelled"),
  ).toBeVisible();
  await expect(run).toBeDisabled();
  await page.getByRole("button", { name: "Force off", exact: true }).click();
  await expect(run).toBeEnabled();
});

test("The Queue restores a Cap fill and preserves the artist search while polling", async ({
  page,
}) => {
  await openCockpit(page);
  const queue = page.locator("#queueCard");
  const cap = queue.getByRole("button", { name: "Cap", exact: true });
  const dryRun = queue.getByLabel("Dry run", { exact: true });
  const target = queue.getByLabel("Maximum playlist length");
  const fill = queue.getByRole("button", { name: "Fill", exact: true });
  await expect(queue.getByLabel("Artists to add")).toHaveValue("20");
  await expect(dryRun).toBeChecked();
  await cap.click();
  await target.fill("24");
  const start = "/commands/fill-queue-from-lastfm";
  const launched = postedTo(page, start);
  await fill.click();
  const launch = await launched;
  expect(Object.fromEntries(new URL(launch.url()).searchParams)).toEqual({
    max_playlist_length: "24",
    dry_run: "true",
  });
  const { job_id: jobId } = await (await launch.response()).json();
  const job = `${start}-jobs/${jobId}`;
  const search = queue.getByRole("textbox", { name: "Spotify artist search" });
  await expect(search).toBeVisible();
  await page.reload();
  await expect(search).toBeVisible();
  await expect(cap).toHaveAttribute("aria-pressed", "true");
  await expect(target).toHaveValue("24");
  await expect(target).toBeDisabled();
  const poll = page.waitForResponse(
    (response) => new URL(response.url()).pathname === job && response.ok(),
  );
  await search.fill("Vesper Static");
  await poll;
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("Vesper Static");

  const found = postedTo(page, job + "/choice");
  const searchButton = queue.getByRole("button", {
    name: "Search",
    exact: true,
  });
  await searchButton.click();
  expect((await found).postDataJSON()).toEqual({
    choice: "search:Vesper Static",
  });
  await expect(
    queue.getByText("Found the same sample Spotify artist"),
  ).toBeVisible();
  await expect(search).toHaveValue("Vesper Static");
  await expect(searchButton).toBeEnabled();

  const chosen = postedTo(page, job + "/choice");
  await queue.getByRole("button", { name: /Vesper Static/ }).click();
  expect((await chosen).postDataJSON()).toEqual({
    choice: "sample-queue-artist",
  });
  await expect(queue.getByText("Sample Queue fill finished")).toBeVisible();
  await expect(queue.locator(".blast-action")).toHaveText("would add");
  await expect(fill).toBeEnabled();
  await expect(dryRun).toBeEnabled();
});

test("The Queue previews Flush and can still stop a restored live flush in Flush Mode", async ({
  page,
}) => {
  await openCockpit(page);
  const queue = page.locator("#queueCard");
  const flush = queue.getByRole("button", { name: "Flush", exact: true });
  const fill = queue.getByRole("button", { name: "Fill", exact: true });
  const dryRun = queue.getByLabel("Dry run", { exact: true });
  const stop = queue.getByTitle("Stop routine", { exact: true });
  const start = "/commands/flush-queue";
  const preview = postedTo(page, start);
  await flush.click();
  expect(new URL((await preview).url()).searchParams.get("dry_run")).toBe(
    "true",
  );
  await expect(queue.getByText("Soft Relay · After the Signal")).toBeVisible();

  await dryRun.uncheck();
  const prompt = "Advance the first 10 artists in The Queue?";
  await confirmAction(page, flush, prompt, false);
  const launched = postedTo(page, start);
  await confirmAction(page, flush, prompt, true);
  const launch = await launched;
  expect(new URL(launch.url()).searchParams.get("dry_run")).toBe("false");
  const { job_id: jobId } = await (await launch.response()).json();
  const job = `${start}-jobs/${jobId}`;
  await expect(stop).toBeEnabled();
  await page.reload();
  await expect(queue.getByText("Advancing the sample Queue")).toBeVisible();
  await expect(dryRun).not.toBeChecked();
  await expect(dryRun).toBeDisabled();

  await page.getByRole("button", { name: "Force on", exact: true }).click();
  await expect(page.locator("#flushModeState")).toHaveText("Active");
  const cancelled = postedTo(page, job + "/cancel");
  await stop.click();
  await cancelled;
  await expect(queue.getByText("Sample playlist job cancelled")).toBeVisible();
  await expect(fill).toBeDisabled();
  await expect(flush).toBeDisabled();
  await page.getByRole("button", { name: "Force off", exact: true }).click();
  await expect(fill).toBeEnabled();
  await expect(flush).toBeEnabled();
});

test("Discographies keeps the draft mounted while progress updates and restores added albums", async ({
  page,
}) => {
  await openCockpit(page);
  const panel = page.locator("#discographyCard");
  const dryRun = panel.getByLabel("Dry run", { exact: true });
  const start = "/commands/plan-discographies";
  await expect(dryRun).toBeChecked();
  const launched = postedTo(page, start);
  await panel.getByRole("button", { name: "Plan", exact: true }).click();
  const launch = await launched;
  expect(new URL(launch.url()).searchParams.get("dry_run")).toBe("true");
  const { job_id: jobId } = await (await launch.response()).json();
  const job = `${start}-jobs/${jobId}`;
  const matched = postedTo(page, job + "/choice");
  const initialReview = page.waitForResponse(
    (response) => new URL(response.url()).pathname === job && response.ok(),
  );
  await panel
    .getByRole("button", { name: "Vesper Static", exact: true })
    .click();
  expect((await matched).postDataJSON()).toEqual({
    choice: "sampleartist",
    request_id: null,
  });
  await initialReview;

  const studio = panel.locator('[data-discography-release-id="samplestudio"]');
  const live = panel.locator('[data-discography-release-id="samplelive"]');
  const links = panel.getByLabel("Spotify album links or URIs");
  await expect(studio).toBeChecked();
  await studio.uncheck();
  await live.check();
  const uri = "spotify:album:samplelinked";
  await links.fill(uri);
  await links.evaluate((field) => {
    field.addEventListener("blur", () => {
      field.dataset.draftBlurred = "true";
    });
  });
  await page.route(`**${job}`, async (route) => {
    const response = await route.fetch();
    const snapshot = await response.json();
    if (snapshot.discography_pending_choice?.request_id === "sample-review-1")
      snapshot.detail = "Updated review progress while you edit";
    await route.fulfill({ response, json: snapshot });
  });
  await expect(
    panel.getByText("Updated review progress while you edit"),
  ).toBeVisible();
  await expect(links).toBeFocused();
  await expect(links).toHaveValue(uri);
  await expect(links).not.toHaveAttribute("data-draft-blurred", "true");
  await expect(live).toBeChecked();
  await expect(studio).not.toBeChecked();

  const added = postedTo(page, job + "/choice");
  await panel.getByRole("button", { name: "Add albums" }).click();
  expect((await added).postDataJSON()).toEqual({
    choice: "add",
    release_ids: ["samplelive"],
    album_references: [uri],
    request_id: "sample-review-1",
  });
  const linked = panel.locator('[data-discography-release-id="samplelinked"]');
  await expect(linked).toBeChecked();
  await expect(panel.getByText("Added sample album by link.")).toBeVisible();
  await page.reload();
  await expect(linked).toBeChecked();
  await expect(live).toBeChecked();
  await expect(studio).not.toBeChecked();
  await expect(panel.getByText("2 selected · 1 day")).toBeVisible();
  const submitted = postedTo(page, job + "/choice");
  await panel.getByRole("button", { name: "Use selected releases" }).click();
  expect((await submitted).postDataJSON()).toEqual({
    choice: "select",
    release_ids: ["samplelive", "samplelinked"],
    request_id: "sample-review-2",
  });
  await expect(
    panel.getByText("Sample discography plan finished"),
  ).toBeVisible();
  await expect(
    panel.getByRole("link", { name: "Signals at Dawn" }),
  ).toHaveAttribute("href", "https://open.spotify.com/album/samplelinked");
});

test("Discographies restores the live marker decision and can keep the markers", async ({
  page,
}) => {
  await openCockpit(page);
  const panel = page.locator("#discographyCard");
  await panel.getByLabel("Dry run", { exact: true }).uncheck();
  const start = "/commands/plan-discographies";
  const launched = postedTo(page, start);
  await panel.getByRole("button", { name: "Plan", exact: true }).click();
  const launch = await launched;
  expect(new URL(launch.url()).searchParams.get("dry_run")).toBe("false");
  const { job_id: jobId } = await (await launch.response()).json();
  await panel
    .getByRole("button", { name: "Vesper Static", exact: true })
    .click();
  await panel.getByRole("button", { name: "Use selected releases" }).click();
  await expect(
    panel.getByRole("button", { name: "Remove artists" }),
  ).toBeVisible();
  await page.reload();
  await expect(
    panel.getByRole("button", { name: "Remove artists" }),
  ).toBeVisible();
  const kept = postedTo(page, `${start}-jobs/${jobId}/choice`);
  await panel.getByRole("button", { name: "Keep markers" }).click();
  expect((await kept).postDataJSON()).toEqual({
    choice: "keep",
    request_id: null,
  });
  await expect(panel.getByText("Sample markers kept")).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "Plan", exact: true }),
  ).toBeEnabled();
});

test("New Release Check preserves search input and reconnects to a standalone single decision", async ({
  page,
}) => {
  const start = "/commands/check-new-releases";
  const statePath = start + "-state";
  const initialized = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === start + "-jobs" && response.ok(),
  );
  await openCockpit(page);
  await initialized;
  const panel = page.locator("#releaseCheckCard");
  const dryRun = panel.getByLabel("Dry run", { exact: true });
  const run = panel.getByRole("button", { name: "Run", exact: true });
  await expect(dryRun).toBeChecked();
  const requests = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if ([start, statePath].includes(url.pathname))
      requests.push(`${request.method()} ${url.pathname}${url.search}`);
  });
  const launched = postedTo(page, start);
  await run.click();
  const launch = await launched;
  expect(new URL(launch.url()).searchParams.get("dry_run")).toBe("true");
  expect(requests.slice(0, 2)).toEqual([
    `GET ${statePath}`,
    `POST ${start}?dry_run=true`,
  ]);
  const { job_id: jobId } = await (await launch.response()).json();
  const choiceUrl = `${start}-jobs/${jobId}/choice`;
  const search = panel.getByRole("textbox", { name: "Spotify artist search" });
  await expect(
    panel.getByRole("button", { name: "Skip permanently" }),
  ).toBeVisible();
  await search.fill("Vesper Static Band");
  const cachedPoll = await page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.pathname === statePath &&
      url.searchParams.get("known_fingerprint") === "sample-release-check" &&
      response.ok()
    );
  });
  expect((await cachedPoll.json()).state).toBeNull();
  await expect(search).toHaveValue("Vesper Static Band");
  await expect(search).toBeFocused();
  const searched = postedTo(page, choiceUrl);
  await panel.getByRole("button", { name: "Search", exact: true }).click();
  expect((await searched).postDataJSON()).toEqual({
    choice: "search:Vesper Static Band",
  });
  const mapped = postedTo(page, choiceUrl);
  await panel.getByRole("button", { name: /Vesper Static Band/ }).click();
  expect((await mapped).postDataJSON()).toEqual({ choice: "sampleband" });
  const keep = panel.getByRole("button", { name: "Keep pending" });
  await expect(keep).toBeVisible();
  await page.reload();
  await expect(keep).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "Add to Wine Cellar" }),
  ).toBeVisible();
  const kept = postedTo(page, choiceUrl);
  await keep.click();
  expect((await kept).postDataJSON()).toEqual({ choice: "pending" });
  await expect(
    panel.getByText("Sample new-release check finished"),
  ).toBeVisible();
  await expect(
    panel.getByText(/Release window: 2024-10-24 through 2024-10-31/),
  ).toBeVisible();
  await expect(panel.getByText(/Wine Cellar: pending/)).toBeVisible();
  await expect(run).toBeEnabled();
});

test("New Release Check rereads the server after a conflicting browser backup", async ({
  page,
}) => {
  const cacheKey = "spotify-manager-release-check-state-v1";
  const cached = {
    fingerprint: "browser-backup",
    updated_at: "2024-10-31T10:00:00Z",
    state: {
      updated_at: "2024-10-31T10:00:00Z",
      artist_mappings: { cached: { spotify_id: "older" } },
    },
  };
  const server = {
    fingerprint: "server-after-conflict",
    updated_at: "2024-10-31T11:00:00Z",
    state: {
      updated_at: "2024-10-31T11:00:00Z",
      artist_mappings: { server: { spotify_id: "newer" } },
    },
  };
  await page.addInitScript(
    ({ key, snapshot }) => {
      localStorage.setItem(key, JSON.stringify(snapshot));
    },
    { key: cacheKey, snapshot: cached },
  );
  const writes = [];
  await page.route("**/commands/check-new-releases-state", async (route) => {
    const request = route.request();
    if (request.method() === "PUT") {
      writes.push(request.postDataJSON());
      await route.fulfill({
        status: 409,
        json: { detail: "Sample state changed" },
      });
      return;
    }
    const earlier = {
      fingerprint: "server-before-conflict",
      updated_at: "2024-10-31T09:00:00Z",
      state: {},
    };
    await route.fulfill({ json: writes.length ? server : earlier });
  });
  await openCockpit(page);
  await expect
    .poll(() =>
      page.evaluate((key) => JSON.parse(localStorage.getItem(key)), cacheKey),
    )
    .toEqual(server);
  expect(writes).toEqual([
    {
      expected_server_fingerprint: "server-before-conflict",
      state: cached.state,
    },
  ]);
});

test("annual routines reconnect to the same match and retain open rankings during refresh", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await openCockpit(page);
  const annual = page.getByRole("region", { name: "New Year's Routines" });
  const run = annual.getByRole("button", { name: "Run", exact: true });
  const dryRun = annual.getByLabel("Dry run", { exact: true });
  const start = "/commands/new-year";
  await expect(dryRun).toBeChecked();
  const row = await annual.locator(".panel-strip").evaluate((strip) =>
    Array.from(strip.children, (element) => {
      const { top, height } = element.getBoundingClientRect();
      return Math.round(top + height / 2);
    }),
  );
  expect(new Set(row).size).toBe(1);
  const requested = postedTo(page, start);
  const launched = page.waitForResponse(
    (response) => new URL(response.url()).pathname === start && response.ok(),
  );
  await run.click();
  expect(new URL((await requested).url()).search).toBe("?dry_run=true");
  const { job_id: jobId } = await (await launched).json();
  const jobPath = start + "-jobs/" + jobId;
  const album = annual.getByRole("button", { name: /Soft Relay/ });
  await expect(dryRun).toBeDisabled();
  await expect(album).toHaveAttribute("data-request-id", "sample-annual-album");
  await album.focus();
  await page.waitForResponse(
    (response) => new URL(response.url()).pathname === jobPath && response.ok(),
  );
  await expect(album).toBeFocused();

  const initialStatus = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/state/summary" && response.ok(),
  );
  await page.reload();
  await expect(album).toHaveAttribute("data-job-id", jobId);
  await expect(dryRun).toBeDisabled();
  await expect(page.getByText("4 / 4 sources available")).toBeVisible();
  await initialStatus;

  let releasePoll;
  const delayedPoll = new Promise((resolve) => {
    releasePoll = resolve;
  });
  await page.route("**" + jobPath, async (route) => {
    await delayedPoll;
    await route.continue();
  });

  const matched = postedTo(page, jobPath + "/match");
  await annual
    .getByRole("button", { name: "No match · drop this entry" })
    .click();
  expect((await matched).postDataJSON()).toEqual({
    request_id: "sample-annual-album",
    choice: "",
  });
  const ranking = annual.locator('details[data-ranking="albums"]');
  const summary = ranking.locator("summary");
  const boardRefresh = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/library-mirrors/status" &&
      response.ok(),
  );
  try {
    await summary.click();
    await summary.focus();
    await expect(
      ranking.getByText(/18 scrobbles · dropped \(no match\)/),
    ).toBeVisible();
  } finally {
    releasePoll();
  }
  await boardRefresh;
  await expect(summary).toBeFocused();
  await expect(ranking).toHaveAttribute("open", "");
  await annual.getByText("Top tracks · 2024", { exact: true }).click();
  await expect(
    annual.getByRole("link", { name: "Spotify marker" }),
  ).toHaveAttribute(
    "href",
    "https://open.spotify.com/track/sample-track-marker",
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
});

test("annual routines require live confirmation and cancel the exact active job", async ({
  page,
}) => {
  await openCockpit(page);
  const annual = page.getByRole("region", { name: "New Year's Routines" });
  const run = annual.getByRole("button", { name: "Run", exact: true });
  const start = "/commands/new-year";
  const prompt =
    "Run New Year's routines and apply the planned Spotify changes?";
  const launches = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === start
    ) {
      launches.push(request.url());
    }
  });
  await annual.getByLabel("Dry run").uncheck();
  await confirmAction(page, run, prompt, false);
  expect(launches).toHaveLength(0);
  const launched = page.waitForResponse(
    (response) => new URL(response.url()).pathname === start && response.ok(),
  );
  await confirmAction(page, run, prompt, true);
  const response = await launched;
  expect(new URL(response.url()).search).toBe("?dry_run=false");
  const { job_id: jobId } = await response.json();
  const cancelled = postedTo(page, start + "-jobs/" + jobId + "/cancel");
  await annual.getByRole("button", { name: "Stop annual routines" }).click();
  await cancelled;
  await expect(
    annual.getByText(/cancelled · Sample playlist job cancelled/),
  ).toBeVisible();
  await expect(run).toBeEnabled();
  await expect(annual.getByRole("button", { name: /Soft Relay/ })).toBeHidden();
});

test("Requeue requires live confirmation and reconnects to the exact pending album", async ({
  page,
  request,
}) => {
  await openCockpit(page);
  const panel = page.locator("#requeueForADreamCard");
  const dryRun = panel.getByLabel("Dry run");
  const run = panel.getByRole("button", { name: "Run", exact: true });
  const start = "/commands/flush-requeue-for-a-dream";
  const launches = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === start) launches.push(request);
  });
  await expect(dryRun).toBeChecked();
  await dryRun.uncheck();
  const warning = "Advance the first Requeue for a Dream artist?";
  await confirmAction(page, run, warning, false);
  expect(launches).toHaveLength(0);
  const launch = postedTo(page, start);
  await confirmAction(page, run, warning, true);
  expect(new URL((await launch).url()).searchParams.get("dry_run")).toBe(
    "false",
  );
  await expect(panel.getByText("Rooms Without Windows")).toBeVisible();
  await page.reload();
  await expect(panel.getByText("Rooms Without Windows")).toBeVisible();
  await expect(dryRun).not.toBeChecked();
  await expect(dryRun).toBeDisabled();

  const jobPath = start + "-jobs/sample-requeue-1";
  const choice = jobPath + "/choice";
  let capture;
  const heldPoll = new Promise((resolve) => {
    capture = resolve;
  });
  await page.route(
    "**" + jobPath,
    async (route) => {
      const snapshot = await route.fetch();
      capture({ route, snapshot });
    },
    { times: 1 },
  );
  const older = await heldPoll;
  expect((await older.snapshot.json()).requeue_pending_choice.request_id).toBe(
    "sample-choice-1",
  );
  const skipped = postedTo(page, choice);
  await panel.getByRole("button", { name: "Skip album" }).click();
  expect((await skipped).postDataJSON()).toEqual({
    request_id: "sample-choice-1",
    choice: "skip",
  });
  await expect(panel.getByText("Only a Receiver")).toBeVisible();
  const staleDelivered = page.waitForResponse(async (response) => {
    if (new URL(response.url()).pathname !== jobPath || !response.ok())
      return false;
    return (
      (await response.json()).requeue_pending_choice?.request_id ===
      "sample-choice-1"
    );
  });
  await older.route.fulfill({ response: older.snapshot });
  await staleDelivered;
  await expect(panel.getByText("Only a Receiver")).toBeVisible();
  await expect(panel.getByText("Rooms Without Windows")).toBeHidden();
  const stale = await request.post(choice, {
    ...credentials,
    data: { request_id: "sample-choice-1", choice: "accept" },
  });
  expect(stale.status()).toBe(409);
  const accepted = postedTo(page, choice);
  await panel.getByRole("button", { name: "Accept album" }).click();
  expect((await accepted).postDataJSON()).toEqual({
    request_id: "sample-choice-2",
    choice: "accept",
  });
  await expect(panel.getByText("Sample album accepted")).toBeVisible();
  await expect(panel.getByText("Next: Only a Receiver")).toBeVisible();
  await expect(panel.getByText("Signals at Dawn")).toBeVisible();
  await expect(panel.getByText("Playlist: 8 → 8 tracks")).toBeVisible();
  await expect(run).toBeEnabled();
});

test("Requeue previews album exhaustion and can cancel the current album review", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await openCockpit(page);
  const panel = page.getByRole("region", { name: "Requeue for a dream" });
  const run = panel.getByRole("button", { name: "Run", exact: true });
  const skip = panel.getByRole("button", { name: "Skip album" });
  const dryRun = panel.getByLabel("Dry run");
  await expect(dryRun).toBeChecked();
  await run.click();
  await expect(panel.getByText(/would be removed in a live run/)).toBeVisible();
  await skip.click();
  await expect(skip).toHaveAttribute("data-request-id", "sample-choice-2");
  await skip.click();
  await expect(
    panel.getByText(/the current track would be removed/),
  ).toBeVisible();
  await expect(panel.getByText("Playlist: 8 → 7 tracks")).toBeVisible();
  await expect(run).toBeEnabled();

  await run.click();
  const cancellation = postedTo(
    page,
    "/commands/flush-requeue-for-a-dream-jobs/sample-requeue-2/choice",
  );
  await panel.getByRole("button", { name: "Cancel", exact: true }).click();
  expect((await cancellation).postDataJSON()).toEqual({
    request_id: "sample-choice-1",
    choice: "cancel",
  });
  await expect(panel.getByText("Sample album review cancelled")).toBeVisible();
  await expect(run).toBeEnabled();
});

test("shared state preserves guided edits, confirmation, and stale revision recovery", async ({
  page,
}) => {
  await openCockpit(page);
  await page.getByRole("button", { name: "View", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Shared state" });
  const namespace = dialog.getByLabel("State namespace");
  await namespace.selectOption("discography");
  await dialog
    .locator("#stateGuidedEditor")
    .getByRole("combobox")
    .selectOption(JSON.stringify("requeue"));
  await expect(dialog.getByText("Unsaved changes")).toBeVisible();
  const discard = page.waitForEvent("dialog").then(async (confirmation) => {
    const message = confirmation.message();
    await confirmation.dismiss();
    expect(message).toBe("Discard unsaved state edits?");
  });
  await Promise.all([discard, page.keyboard.press("Escape")]);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Unsaved changes")).toBeVisible();
  await page.setViewportSize({ width: 320, height: 740 });
  await dialog.getByRole("button", { name: "Advanced JSON" }).click();
  expect(
    await dialog.evaluate(
      (editor) => editor.scrollWidth === editor.clientWidth,
    ),
  ).toBe(true);
  const json = dialog.getByLabel("Shared state JSON");
  expect(JSON.parse(await json.inputValue()).next_queue).toBe("requeue");
  const path = "/state/namespaces/discography";
  const save = dialog.getByRole("button", { name: "Save", exact: true });
  const warning = "Replace the shared state namespace “discography”?";
  let releaseSave;
  const heldSave = new Promise((resolve) => {
    releaseSave = resolve;
  });
  const holdSave = async (route) => {
    await heldSave;
    await route.continue();
  };
  await page.route(`**${path}`, holdSave);
  const saved = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path &&
      response.request().method() === "PUT" &&
      response.ok(),
  );
  await confirmAction(page, save, warning, true);
  await expect(namespace).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Reload" })).toBeDisabled();
  await expect(json).toBeDisabled();
  releaseSave();
  expect((await saved).request().postDataJSON()).toEqual({
    expected_revision: "sample-revision-1",
    value: { version: 1, next_queue: "requeue" },
  });
  await page.unroute(`**${path}`, holdSave);
  await expect(dialog.getByText("sample-revision-2")).toBeVisible();
  await expect(json).toBeEnabled();

  const competingEdit = await page.request.put(path, {
    ...credentials,
    data: {
      expected_revision: "sample-revision-2",
      value: { version: 1, next_queue: "memory_lane" },
    },
  });
  expect(competingEdit.ok()).toBe(true);
  const stale = JSON.stringify({ version: 1, next_queue: "newfoundland" });
  await json.fill(stale);
  await confirmAction(page, save, warning, true);
  await expect(
    page.getByText("State changed elsewhere. Reload before saving."),
  ).toBeVisible();
  await expect(json).toHaveValue(stale);
  await confirmAction(
    page,
    dialog.getByRole("button", { name: "Reload" }),
    "Discard unsaved state edits and reload?",
    true,
  );
  await expect(dialog.getByText("sample-revision-3")).toBeVisible();
  expect(JSON.parse(await json.inputValue()).next_queue).toBe("memory_lane");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toBeHidden();
  const exported = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const attachment = await exported;
  expect(attachment.suggestedFilename()).toBe("spotify-manager-state.json");
  const document = JSON.parse(await readFile(await attachment.path(), "utf8"));
  expect(document.namespaces.discography.value.next_queue).toBe("memory_lane");
});

test("shared state ignores a delayed editor response after signing out", async ({
  page,
}) => {
  await openCockpit(page);
  let releaseRead;
  const heldRead = new Promise((resolve) => {
    releaseRead = resolve;
  });
  const holdRead = async (route) => {
    await heldRead;
    await route.continue();
  };
  await page.route("**/state", holdRead);
  const requested = page.waitForRequest(
    (request) => new URL(request.url()).pathname === "/state",
  );
  const view = page.getByRole("button", { name: "View", exact: true });
  await view.click();
  await requested;
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("App password")).toBeFocused();
  const completed = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/state" && response.ok(),
  );
  releaseRead();
  await completed;
  await page.unroute("**/state", holdRead);
  await submitPassword(page, credentials.headers["X-App-Password"]);
  const dialog = page.getByRole("dialog", { name: "Shared state" });
  await expect(dialog).toBeHidden();
  await expect(page.locator("#stateRevision")).toHaveText("Loading…");
  await expect(page.locator("#stateEditor")).toHaveValue("");
  await view.click();
  await expect(dialog.getByText("sample-revision-1")).toBeVisible();
});
