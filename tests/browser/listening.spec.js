import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

test.use({ reducedMotion: "reduce" });

async function unlock(page) {
  await page.goto("/lastfm");
  await expect(page.locator("#login")).toBeVisible();
  await page
    .getByLabel("App password", { exact: true })
    .fill("browser-test-password");
  await page.getByRole("button", { name: "Unlock explorer" }).click();
  await expect(page.locator("#workspace")).toBeVisible();
  await expect(page.locator("#metric-plays")).not.toHaveText("—");
  await expect(page.locator("#workspace")).toHaveAttribute(
    "aria-busy",
    "false",
  );
}

async function allTime(page) {
  await page.getByRole("button", { name: "All time", exact: true }).click();
  await expect(page.locator("#metric-plays")).toHaveText("781");
  await expect(page.locator("#workspace")).toHaveAttribute(
    "aria-busy",
    "false",
  );
}

async function downloadCSV(page, view) {
  const pending = page.waitForEvent("download");
  await page.locator(`[data-csv="${view}"]`).click();
  return readFile(await (await pending).path(), "utf8");
}

test("shell is private, charts render, and entity records paginate", async ({
  page,
}) => {
  const failures = [];
  page.on("pageerror", (error) => failures.push(error.message));
  await page.goto("/lastfm");
  await expect(page.locator("#workspace")).toBeHidden();
  const unauthorized = await page.request.get("/lastfm/analytics/status");
  expect(unauthorized.status()).toBe(401);
  await unlock(page);
  await allTime(page);
  await expect(page.locator("#tab-overview canvas")).toHaveCount(3);
  await page.screenshot({
    path: test.info().outputPath("desktop.png"),
    fullPage: true,
  });
  await page
    .locator("#rankings-table")
    .getByRole("button", { name: "Alpha", exact: true })
    .click();
  await expect(page.locator("#detail")).toBeVisible();
  await expect(page.locator("#detail-title")).toHaveText("Alpha");
  await expect(page.locator("#detail-facts")).toContainText("156");
  await expect(page.locator("#records-page")).toContainText("Page 1");
  await page.locator("#records-next").click();
  await expect(page.locator("#records-page")).toContainText("Page 2");
  await page.locator("#close-detail").click();
  await page.getByRole("button", { name: "Lock", exact: true }).click();
  await expect(page.locator("#workspace")).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem("sm_pw"))).toBeNull();
  expect(failures).toEqual([]);
});

test("a delayed rejected sign-in cannot lock an Explorer session opened by a newer attempt", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/lastfm");
  await expect(page.locator("#login")).toBeVisible();
  await page.evaluate(() => {
    const read = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      if (
        input !== "/auth/check" ||
        options.headers["X-App-Password"] !== "earlier-sample"
      )
        return read(input, options);
      await new Promise((resolve) => {
        window.finishEarlierSignIn = resolve;
      });
      return Response.json(
        { detail: "The earlier password was rejected." },
        { status: 401 },
      );
    };
  });
  const password = page.getByLabel("App password", { exact: true });
  const signIn = page.getByRole("button", { name: "Unlock explorer" });
  await password.fill("earlier-sample");
  await signIn.click();
  await page.waitForFunction(
    () => typeof window.finishEarlierSignIn === "function",
  );
  await password.fill("browser-test-password");
  await signIn.click();
  await expect(page.locator("#workspace")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await page.evaluate(async () => {
    window.finishEarlierSignIn();
    await new Promise(requestAnimationFrame);
  });
  await expect(page.locator("#workspace")).toBeVisible();
  await expect(page.locator("#login")).toBeHidden();
  await expect(page.locator("#metric-plays")).not.toHaveText("—");
});

test("a connection failure at startup leaves the Explorer sign-in form available", async ({
  page,
}) => {
  await page.route(
    "**/auth/check",
    (route) =>
      route.fulfill({
        status: 503,
        json: { detail: "Connection unavailable." },
      }),
    { times: 1 },
  );
  await page.goto("/lastfm");
  await expect(page.locator("#status")).toContainText(
    "Could not connect to Spotify Manager",
  );
  await expect(page.locator("#login")).toBeVisible();
  await page
    .getByLabel("App password", { exact: true })
    .fill("browser-test-password");
  await page.getByRole("button", { name: "Unlock explorer" }).click();
  await expect(page.locator("#workspace")).toBeVisible();
});

test("archive check failures keep the visible view and a completed refresh reloads it once", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const initial = page.waitForResponse(
    async (response) =>
      new URL(response.url()).pathname === "/lastfm/analytics/status" &&
      response.ok() &&
      Boolean((await response.json()).metadata),
  );
  await unlock(page);
  const ready = await (await initial).json();
  const table = await page.locator("#rankings-table table").elementHandle();
  const overviewReads = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/lastfm/analytics/overview")
      overviewReads.push(request);
  });
  let attempts = 0;
  await page.route("**/lastfm/analytics/status**", (route) => {
    const forced = new URL(route.request().url()).searchParams.has("refresh");
    if (!forced)
      return route.fulfill({
        json: { ...ready, state: "ready", checking: false },
      });
    attempts++;
    if (attempts === 1)
      return route.fulfill({
        status: 503,
        json: { detail: "Publication check unavailable." },
      });
    return route.fulfill({
      json: { ...ready, state: "ready", checking: true },
    });
  });
  const retry = page.getByRole("button", { name: "Check publication again" });
  await retry.click();
  await expect(page.locator("#status")).toContainText(
    "Your last loaded view remains visible",
  );
  await page.evaluate(() => new Promise(requestAnimationFrame));
  expect(overviewReads).toHaveLength(0);
  expect(await table.evaluate((element) => element.isConnected)).toBe(true);

  const reloaded = page.waitForResponse("**/lastfm/analytics/overview?*");
  await retry.click();
  expect(await table.evaluate((element) => element.isConnected)).toBe(true);
  await reloaded;
  await expect(page.locator("#workspace")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  expect(overviewReads).toHaveLength(1);
  expect(attempts).toBe(2);
});

test("a late publication check cannot replace the result of a newer check", async ({
  page,
}) => {
  await unlock(page);
  await page.evaluate(() => {
    const read = window.fetch.bind(window);
    let held = false;
    window.fetch = async (input, options) => {
      if (held || !String(input).includes("/analytics/status?refresh=true"))
        return read(input, options);
      held = true;
      await new Promise((resolve) => {
        window.finishEarlierPublication = resolve;
      });
      return Response.json(
        { detail: "An earlier check failed." },
        { status: 503 },
      );
    };
  });
  const retry = page.getByRole("button", { name: "Check publication again" });
  await retry.click();
  await page.waitForFunction(
    () => typeof window.finishEarlierPublication === "function",
  );
  const refreshed = page.waitForResponse("**/lastfm/analytics/overview?*");
  await retry.click();
  await refreshed;
  await expect(page.locator("#workspace")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const status = page.locator("#status");
  const message = await status.textContent();
  await page.evaluate(async () => {
    window.finishEarlierPublication();
    await new Promise(requestAnimationFrame);
  });
  await expect(status).toHaveText(message);
  await expect(page.locator("#workspace")).toHaveAttribute(
    "aria-busy",
    "false",
  );
});

test("a failed record page keeps the visible results and lets the same page be retried", async ({
  page,
}) => {
  await unlock(page);
  await allTime(page);
  await page
    .locator("#rankings-table")
    .getByRole("button", { name: "Alpha", exact: true })
    .click();
  await expect(page.locator("#records-page")).toContainText("Page 1");
  const rows = page.locator("#records-table");
  const firstPage = await rows.innerText();
  const next = page.locator("#records-next");
  const csv = page
    .getByRole("dialog", { name: "Alpha" })
    .getByRole("button", { name: "Export page CSV" });
  let release;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  let attempts = 0;
  await page.route(
    (url) =>
      url.pathname === "/lastfm/analytics/scrobbles" &&
      url.searchParams.get("page") === "2",
    async (route) => {
      attempts += 1;
      if (attempts > 1) return route.continue();
      await pending;
      await route.fulfill({
        status: 503,
        json: { detail: "Recorded plays are temporarily unavailable." },
      });
    },
  );
  await next.click();
  await expect(next).toBeDisabled();
  await expect(next).toBeFocused();
  await expect(csv).toBeDisabled();
  await next.evaluate((button) => button.click());
  release();
  await expect(page.locator("#detail-loading")).toHaveText(
    "Recorded plays are temporarily unavailable.",
  );
  expect(attempts).toBe(1);
  expect(await rows.innerText()).toBe(firstPage);
  await expect(page.locator("#records-page")).toContainText("Page 1");
  await expect(csv).toBeEnabled();
  await next.click();
  await expect(page.locator("#records-page")).toContainText("Page 2");
  expect(attempts).toBe(2);
});

test("closing a pending artist dialog discards its late error and restores focus", async ({
  page,
}) => {
  await unlock(page);
  await allTime(page);
  await page.evaluate(() => {
    const fetchRecord = window.fetch.bind(window);
    let delayed = false;
    window.fetch = async (input, options) => {
      if (delayed || !String(input).includes("/analytics/entities/artist/"))
        return fetchRecord(input, options);
      delayed = true;
      await new Promise((resolve) => {
        window.failOldExplorerRead = resolve;
      });
      const response = Response.json(
        { detail: "Older artist read failed." },
        { status: 503 },
      );
      const readBody = response.json.bind(response);
      response.json = async () => {
        const body = await readBody();
        setTimeout(() => {
          window.oldExplorerReadHandled = true;
        });
        return body;
      };
      return response;
    };
  });
  const rankings = page.locator("#rankings-table");
  const alpha = rankings.getByRole("button", { name: "Alpha", exact: true });
  await alpha.click();
  await expect(page.locator("#detail-loading")).toHaveText(
    "Reading the selected history…",
  );
  await page.keyboard.press("Escape");
  await expect(page.locator("#detail")).toBeHidden();
  await expect(alpha).toBeFocused();
  await rankings.getByRole("button", { name: "Béta", exact: true }).click();
  await expect(page.locator("#detail-title")).toHaveText("Béta");
  await expect(page.locator("#records-table table")).toBeVisible();
  await page.evaluate(() => window.failOldExplorerRead());
  await page.waitForFunction(() => window.oldExplorerReadHandled);
  await expect(page.locator("#detail-loading")).toBeEmpty();
  await expect(page.locator("#detail-title")).toHaveText("Béta");
});

test("taste, discovery, and forgotten favorites have accessible tables", async ({
  page,
}) => {
  const failures = [];
  page.on("pageerror", (error) => failures.push(error.message));
  await unlock(page);
  await allTime(page);
  await page
    .getByRole("button", { name: "Taste over time", exact: true })
    .click();
  await expect(page.locator("#evolution-table table")).toBeAttached();
  await expect(page.locator("#tab-taste canvas")).toHaveCount(3);
  await page.locator("#evolution-mode").selectOption("share");
  await page.locator("#grain").selectOption("week");
  await expect(page.locator("#workspace")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await page.screenshot({
    path: test.info().outputPath("taste.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Discoveries", exact: true }).click();
  await expect(page.locator("#discovery-table")).toContainText("pending");
  await expect(page.locator("#discovery-description")).toContainText(
    "complete calendar days",
  );
  await page.getByRole("button", { name: "Rediscover", exact: true }).click();
  await expect(page.locator("#workspace")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await page.locator("#minimum-plays").fill("1");
  await page.locator("#minimum-gap").fill("30");
  const favorites = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.pathname === "/lastfm/analytics/rediscovery" &&
      url.searchParams.get("minimum_plays") === "1" &&
      url.searchParams.get("minimum_gap") === "30"
    );
  });
  await page
    .getByRole("button", { name: "Find favorites", exact: true })
    .click();
  expect((await favorites).ok()).toBe(true);
  await expect(page.locator("#rediscovery-table")).toContainText(
    "Old Favorite",
  );
  await page
    .locator("#rediscovery-table")
    .getByRole("button", { name: "Old Favorite", exact: true })
    .click();
  await expect(page.locator("#detail-title")).toHaveText("Old Favorite");
  expect(failures).toEqual([]);
});

test("Taste exports raw counts in share mode and Discoveries exports the return denominators", async ({
  page,
}) => {
  await unlock(page);
  await allTime(page);
  await page
    .getByRole("button", { name: "Taste over time", exact: true })
    .click();
  await expect(page.locator("#workspace")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const weekly = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.pathname === "/lastfm/analytics/evolution" &&
      url.searchParams.get("grain") === "week"
    );
  });
  const compared = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/lastfm/analytics/comparison",
  );
  await page.getByLabel("Evolution bucket").selectOption("week");
  const { data: evolution } = await (await weekly).json();
  const { data: comparison } = await (await compared).json();
  await expect(page.locator("#workspace")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await page.getByLabel("Evolution measure").selectOption("share");

  const alpha = comparison.items.find((item) => item.name === "Alpha");
  const first = evolution.breadth[0];
  const exports = [
    [
      "Artist evolution data",
      "evolution",
      [evolution.buckets[0], ...evolution.series.map((item) => item.counts[0])],
    ],
    [
      "Listening breadth data",
      "breadth",
      [
        evolution.buckets[0],
        first.artists,
        first.tracks,
        first.top_artist_share,
      ],
    ],
    [
      "Period comparison data",
      "comparison",
      [
        alpha.name,
        alpha.previous,
        alpha.current,
        alpha.previous_share,
        alpha.current_share,
      ],
    ],
  ];
  for (const [label, view, expected] of exports) {
    await page.getByText(label, { exact: true }).click();
    const csv = await downloadCSV(page, view);
    expect(csv).toContain('"Timezone","Europe/Berlin"');
    expect(csv).toContain(expected.map((value) => `"${value}"`).join(","));
  }

  const cohorts = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/lastfm/analytics/discovery",
  );
  await page.getByRole("button", { name: "Discoveries", exact: true }).click();
  const { data: discovery } = await (await cohorts).json();
  await expect(page.locator("#discovery-table")).toContainText("pending");
  const pending = discovery.cohorts.find(
    (item) => item.eligible_90 < item.artists,
  );
  const row = [
    pending.month,
    pending.artists,
    pending.eligible_7,
    pending.returned_7,
    pending.eligible_30,
    pending.returned_30,
    pending.eligible_90,
    pending.returned_90,
  ];
  const csv = await downloadCSV(page, "discovery");
  expect(csv).toContain('"Eligible 90 days","Returned 90 days"');
  expect(csv).toContain(row.map((value) => `"${value}"`).join(","));
});

test("dates and selected entities restore from the URL", async ({ page }) => {
  await unlock(page);
  await allTime(page);
  await page
    .locator("#rankings-table")
    .getByRole("button", { name: "Alpha", exact: true })
    .click();
  await expect(page.locator("#detail-title")).toHaveText("Alpha");
  expect(new URL(page.url()).searchParams.get("entity")).toHaveLength(64);
  await page.reload();
  await expect(page.locator("#detail-title")).toHaveText("Alpha");
  await expect(page.locator("#metric-plays")).toHaveText("781");
  await page.locator("#close-detail").click();
  await page.locator("#timezone").fill("UTC");
  await page
    .getByRole("button", { name: "Apply filters", exact: true })
    .click();
  await expect(page.locator("#selection-caption")).toContainText("UTC");
  await page.reload();
  await expect(page.locator("#timezone")).toHaveValue("UTC");
  await expect(page.locator("#metric-plays")).toHaveText("781");
});

test("calendar and rhythm selections expose their underlying records", async ({
  page,
}) => {
  await unlock(page);
  await allTime(page);
  await page.locator("#calendar-year").selectOption("2023");
  await page.getByText("Calendar data", { exact: false }).click();
  await page.locator("#calendar-table button:not([disabled])").first().click();
  await expect(page.locator("#detail")).toBeVisible();
  await expect(page.locator("#records-table table")).toBeVisible();
  await expect(page.locator("#from")).toHaveValue("2023-01-01");
  await expect(page.locator("#to")).toHaveValue("2023-01-01");
  await page.locator("#close-detail").click();
  await allTime(page);
  await page.getByText("Weekly rhythm data", { exact: true }).click();
  await page.locator("#rhythm-table button").first().click();
  await expect(page.locator("#filter-chips")).toContainText("Monday · 00:00");
  await page.getByRole("button", { name: "Discoveries", exact: true }).click();
  await expect(page.locator("#discovery-table table")).toBeVisible();
  await expect(page.locator("#filter-chips")).not.toContainText("Monday");
});

test("overview CSV files retain the applied dates when the calendar displays one year", async ({
  page,
}) => {
  await unlock(page);
  await allTime(page);
  const from = await page.locator("#from").inputValue();
  const to = await page.locator("#to").inputValue();
  await page.locator("#calendar-year").selectOption("2023");
  await page.getByText("Calendar data", { exact: false }).click();
  await page.getByText("Weekly rhythm data", { exact: true }).click();

  const views = [
    ["calendar", '"Local date","Recorded plays"', `"${to}","`],
    ["rhythm", '"Weekday (Monday=0)","Local hour"', '"6","23",'],
    ["rankings", '"Name","Artist","Recorded plays"', '"Alpha",'],
  ];
  for (const [view, columns, row] of views) {
    const pending = page.waitForEvent("download");
    await page.locator(`[data-csv="${view}"]`).click();
    const file = await pending;
    expect(file.suggestedFilename()).toBe(
      `listening-${view}-${from}-${to}.csv`,
    );
    const csv = await readFile(await file.path(), "utf8");
    expect(csv).toContain(`"From","${from}"`);
    expect(csv).toContain(`"Through","${to}"`);
    expect(csv).toContain(columns);
    expect(csv).toContain(row);
  }
});

test("PNG and CSV exports include data and safe music names", async ({
  page,
}) => {
  await unlock(page);
  await allTime(page);
  const imageDownload = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Download listening calendar PNG" })
    .click();
  const image = await imageDownload;
  const imageBytes = await readFile(await image.path());
  expect(imageBytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  expect(imageBytes.length).toBeGreaterThan(1000);
  await page.locator("#rank-search").fill("<img");
  await expect(page.locator("#rankings-table button")).toHaveCount(1);
  await expect(page.locator("#rankings-table")).toContainText("onerror");
  expect(await page.locator("#rankings-table img").count()).toBe(0);
  expect(await page.evaluate(() => window.musicNameExecuted)).toBeUndefined();
  await page.locator("#rankings-table button").click();
  await expect(page.locator("#records-table")).toContainText("=formula");
  const csvDownload = page.waitForEvent("download");
  await page.locator('#detail [data-csv="records"]').click();
  const csv = await readFile(await (await csvDownload).path(), "utf8");
  expect(csv).toContain("Source snapshot");
  expect(csv).toContain("Europe/Berlin");
  expect(csv).toContain("'=formula");
});

test("mobile layout fits and keyboard login works", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/lastfm");
  await expect(page.locator("#login")).toBeVisible();
  await page.getByLabel("App password", { exact: true }).focus();
  await page.keyboard.type("browser-test-password");
  await page.keyboard.press("Enter");
  await expect(page.locator("#metric-plays")).not.toHaveText("—");
  await expect(page.locator("#workspace")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: test.info().outputPath("mobile.png"),
    fullPage: true,
  });
  await page.getByText("Calendar data", { exact: false }).click();
  await expect(page.locator("#calendar-table table")).toBeVisible();
});

test("linked views stay visible on a single-row rail through tablet and phone sizes", async ({
  page,
}) => {
  await unlock(page);
  await page.goto("/lastfm?tab=scrobble-map&preset=all&tz=UTC");
  await expect(page.locator("#tab-scrobble-map canvas")).toBeVisible();
  const rail = page.getByRole("navigation", { name: "Listening views" });
  const selected = rail.getByRole("button", { name: "Scrobble map" });
  await expect(selected).toHaveAttribute("aria-current", "page");
  await expect(page.locator("#timezone")).toHaveValue("UTC");

  for (const width of [1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() =>
        rail.evaluate((nav) => {
          const current = nav.querySelector('[aria-current="page"]');
          const railBounds = nav.getBoundingClientRect();
          const currentBounds = current.getBoundingClientRect();
          const tabRows = new Set(
            [...nav.children].map((tab) => tab.offsetTop),
          );
          const headerRows = new Set(
            [...document.querySelectorAll(".header-actions > *")].map(
              (control) => control.offsetTop,
            ),
          );
          return {
            pageFits: document.documentElement.scrollWidth <= innerWidth,
            tabVisible:
              currentBounds.left >= railBounds.left &&
              currentBounds.right <= railBounds.right,
            tabRows: tabRows.size,
            headerRows: headerRows.size,
          };
        }),
      )
      .toEqual({ pageFits: true, tabVisible: true, tabRows: 1, headerRows: 1 });
  }
});

test("dismissed artist suggestions stay closed and the keyboard can choose a fresh result", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await unlock(page);
  await allTime(page);
  await page.evaluate(() => {
    const fetchRanking = window.fetch.bind(window);
    let held = false;
    window.fetch = async (input, options) => {
      const response = await fetchRanking(input, options);
      const url = new URL(input, location.href);
      if (
        held ||
        url.pathname !== "/lastfm/analytics/rankings" ||
        url.searchParams.get("q") !== "bé"
      )
        return response;
      held = true;
      const payload = await response.json();
      await new Promise((resolve) => {
        window.finishDismissedArtistSearch = resolve;
      });
      const replay = Response.json(payload);
      const readBody = replay.json.bind(replay);
      replay.json = async () => {
        const body = await readBody();
        setTimeout(() => {
          window.dismissedArtistSearchHandled = true;
        }, 0);
        return body;
      };
      return replay;
    };
  });
  const search = page.getByLabel("Artist filter", { exact: true });
  const results = page.locator("#artist-results");
  await search.fill("bé");
  await page.waitForFunction(
    () => typeof window.finishDismissedArtistSearch === "function",
  );
  await page
    .getByRole("heading", { name: "Listening Explorer", exact: true })
    .dispatchEvent("pointerdown", { pointerType: "touch" });
  await page.evaluate(() => window.finishDismissedArtistSearch());
  await page.waitForFunction(() => window.dismissedArtistSearchHandled);
  await expect(results).toBeHidden();

  await search.fill("ta");
  const buttons = results.getByRole("button");
  await expect(buttons.nth(1)).toBeVisible();
  await search.press("ArrowDown");
  await expect(buttons.first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(buttons.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(buttons.first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(results).toBeHidden();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("ta");

  await search.fill("bé");
  await expect(results.getByRole("button", { name: /^Béta/ })).toBeVisible();
  await search.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.locator("#filter-chips")).toContainText("Béta");
  await expect(results).toBeHidden();
});

test("artist search applies a visible filter and racing date requests settle correctly", async ({
  page,
}) => {
  await unlock(page);
  await allTime(page);
  await page.locator("#artist-search").fill("bé");
  await page
    .locator("#artist-results")
    .getByRole("button", { name: /Béta/ })
    .click();
  await expect(page.locator("#filter-chips")).toContainText("Béta");
  await expect(page.locator("#metric-artists")).toHaveText("1");
  await page.getByRole("button", { name: /Artist: Béta/ }).click();
  await expect(page.locator("#metric-plays")).toHaveText("781");
  await page.route("**/lastfm/analytics/overview?**", async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("from")?.endsWith("01-20"))
      await new Promise((resolve) => setTimeout(resolve, 300));
    await route.continue();
  });
  await page.getByRole("button", { name: "30 days", exact: true }).click();
  await page.getByRole("button", { name: "90 days", exact: true }).click();
  await expect(page.locator("#workspace")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const current = new URL(page.url());
  const response = await page.request.get("/lastfm/analytics/overview", {
    headers: { "X-App-Password": "browser-test-password" },
    params: {
      from: current.searchParams.get("from"),
      to: current.searchParams.get("to"),
      tz: current.searchParams.get("tz"),
      snapshot: await page.evaluate(
        () =>
          document
            .getElementById("source-footnote")
            .textContent.match(/v1-[a-f0-9]{64}/)[0],
      ),
    },
  });
  const expected = (await response.json()).data.counts.scrobbles;
  await expect(page.locator("#metric-plays")).toHaveText(
    new Intl.NumberFormat().format(expected),
  );
  expect(current.searchParams.get("preset")).toBe("90");
});

test("time capsule restores its reference, exports both views, and opens anniversary records", async ({
  page,
}) => {
  const failures = [];
  page.on("pageerror", (error) => failures.push(error.message));
  await unlock(page);
  await allTime(page);
  await page.getByRole("button", { name: "Time capsule", exact: true }).click();
  await expect(page.locator("#tab-capsule canvas")).toHaveCount(2);
  expect(
    (await page.locator("#anniversaries-chart").boundingBox()).height,
  ).toBeGreaterThan(200);
  expect(
    (await page.locator("#eras-chart").boundingBox()).height,
  ).toBeGreaterThan(400);
  await expect(page.locator("#eras-table table")).toBeVisible();
  await expect(page.locator("#anniversary-description")).toContainText(
    "earlier years",
  );
  await page.locator("#era-reference").selectOption("2024-02");
  await expect(page.locator("#era-comparison")).toContainText("2024-02");
  await page.reload();
  await expect(page.locator("#era-reference")).toHaveValue("2024-02");
  await expect(page.locator("#workspace")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const matrixDownload = page.waitForEvent("download");
  await page.locator('[data-csv="eras"]').click();
  const matrix = await readFile(await (await matrixDownload).path(), "utf8");
  expect(matrix).toContain("Source snapshot");
  expect(matrix).toContain("2024-02");
  expect(matrix).toContain("Partial period");
  const anniversaryDownload = page.waitForEvent("download");
  await page.locator('[data-csv="anniversaries"]').click();
  const anniversaries = await readFile(
    await (await anniversaryDownload).path(),
    "utf8",
  );
  expect(anniversaries).toContain("Anniversary as of");
  expect(anniversaries).toContain("Observed from");
  const pngDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download Musical Eras PNG" }).click();
  const bytes = await readFile(await (await pngDownload).path());
  expect(bytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  await page.locator("#eras-chart").scrollIntoViewIfNeeded();
  const point = await page
    .locator("#eras-chart")
    .evaluate((node) =>
      window.echarts
        .getInstanceByDom(node)
        .convertToPixel({ seriesIndex: 0 }, [0, 1]),
    );
  const rectangle = await page.locator("#eras-chart").boundingBox();
  await page.mouse.click(rectangle.x + point[0], rectangle.y + point[1]);
  await expect(page.locator("#era-comparison")).toContainText("↔");
  await page.screenshot({
    path: test.info().outputPath("time-capsule.png"),
    fullPage: true,
  });
  await page
    .locator("#anniversary-table button:not([disabled])")
    .first()
    .click();
  await expect(page.locator("#detail")).toBeVisible();
  await expect(page.locator("#records-table table")).toBeVisible();
  await expect(page.locator('[data-tab="overview"]')).toHaveAttribute(
    "aria-current",
    "page",
  );
  expect(failures).toEqual([]);
});

test("Time Capsule refreshes grouped periods and keeps the full archive in anniversary exports", async ({
  page,
}) => {
  await unlock(page);
  await allTime(page);
  await page.getByRole("button", { name: "Time capsule", exact: true }).click();
  await expect(page.locator("#eras-table table")).toBeVisible();
  await page.getByLabel("Group similar periods", { exact: true }).check();
  await page.locator("#era-threshold").focus();
  await page.keyboard.press("End");
  await page.locator("#era-reference").selectOption("2023-02");

  const from = "2024-01-01";
  const to = "2024-03-31";
  await page.locator("#from").fill(from);
  await page.locator("#to").fill(to);
  const archiveRequest = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/lastfm/analytics/on-this-day",
  );
  await page
    .getByRole("button", { name: "Apply filters", exact: true })
    .click();
  const { data: archive } = await (await archiveRequest).json();
  await expect(page.locator("#workspace")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const reference = page.locator("#era-reference");
  expect(
    await reference
      .locator("option")
      .evaluateAll((options) => options.map((option) => option.value).sort()),
  ).toEqual(["2024-01", "2024-02", "2024-03"]);
  await expect(reference).toHaveValue(/^2024-/);
  await expect(page.locator("#era-grouped")).toBeChecked();
  await expect(page.locator("#era-threshold")).toHaveValue("100");

  const eras = await downloadCSV(page, "eras");
  expect(eras).toContain(`"From","${from}"`);
  expect(eras).toContain('"Highlight minimum (%)","100"');
  expect(eras).toContain(
    '"Period ordering","Grouped by similarity (average linkage)"',
  );
  expect(eras).not.toContain('"2023-02"');
  const anniversaries = await downloadCSV(page, "anniversaries");
  expect(archive.observed_from).not.toBe(from);
  expect(anniversaries).toContain(`"From","${archive.observed_from}"`);
  expect(anniversaries).toContain(`"Through","${to}"`);

  const chart = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download On This Day PNG" }).click();
  expect((await chart).suggestedFilename()).toBe(
    `listening-anniversaries-${archive.observed_from}-${to}.png`,
  );
});

test("time capsule handles long and empty ranges, safe names, and mobile period navigation", async ({
  page,
}) => {
  await unlock(page);
  await page.getByRole("button", { name: "Time capsule", exact: true }).click();
  await page.locator("#from").fill("1950-01-01");
  await page.locator("#to").fill("2025-12-01");
  await page
    .getByRole("button", { name: "Apply filters", exact: true })
    .click();
  await expect(page.locator("#eras-description")).toContainText("yearly");
  await expect(page.locator("#eras-table")).toContainText("Not comparable");
  await expect(page.locator("#anniversary-table")).toContainText("onerror");
  expect(await page.locator("#anniversary-table img").count()).toBe(0);
  expect(await page.evaluate(() => window.musicNameExecuted)).toBeUndefined();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    .toBe(true);
  await page.screenshot({
    path: test.info().outputPath("time-capsule-mobile.png"),
    fullPage: true,
  });
  await page.locator("#eras-table button:not([disabled])").first().click();
  await expect(page.locator("#detail")).toBeVisible();
  await expect(page.locator("#from")).toHaveValue("2023-01-01");
  await expect(page.locator("#to")).toHaveValue("2023-12-31");
  await page.locator("#close-detail").click();
  await page.getByRole("button", { name: "Time capsule", exact: true }).click();
  await page.locator("#from").fill("2000-01-01");
  await page.locator("#to").fill("2000-01-31");
  await page
    .getByRole("button", { name: "Apply filters", exact: true })
    .click();
  await expect(page.locator("#eras-table")).toContainText("Not comparable");
  await expect(page.locator("#anniversary-table button")).toHaveCount(0);
});

test("era bands, grouped coordinates and highlighting preserve scores across reload and export", async ({
  page,
}) => {
  await unlock(page);
  await allTime(page);
  const labels = ["2023-01", "2023-02", "2023-03", "2023-04", "2023-05"];
  const matrix = [
    [1, 0.03, 0.2, 0.01, null],
    [0.03, 1, 0.02, 0.35, null],
    [0.2, 0.02, 1, 0.05, null],
    [0.01, 0.35, 0.05, 1, null],
    [null, null, null, null, null],
  ];
  let eraRequests = 0;
  await page.route("**/lastfm/analytics/eras?**", async (route) => {
    eraRequests++;
    const response = await route.fetch();
    const body = await response.json();
    body.data = {
      grain: "month",
      periods: labels.map((label, index) => ({
        label,
        start: label + "-01",
        end: label + "-28",
        plays: index === 4 ? 0 : 10,
        artists: index === 4 ? 0 : 2,
        covered: true,
        partial: false,
      })),
      similarities: matrix,
    };
    await route.fulfill({ response, json: body });
  });
  await page.getByRole("button", { name: "Time capsule", exact: true }).click();
  await expect(page.locator("#eras-table table")).toBeVisible();
  await page.getByLabel("Group similar periods", { exact: true }).check();
  const rendered = await page.locator("#eras-chart").evaluate((node) => {
    const chart = window.echarts.getInstanceByDom(node),
      options = chart.getOption();
    const index = options.series[0].data.findIndex(
      (item) => item.originalRow === 0 && item.originalColumn === 1,
    );
    return {
      labels: options.xAxis[0].data,
      type: options.visualMap[0].type,
      pieces: options.visualMap[0].pieces.map((piece) => piece.label),
      color: chart.getVisual({ seriesIndex: 0, dataIndex: index }, "color"),
      diagonal: chart.getVisual({ seriesIndex: 1, dataIndex: 0 }, "color"),
    };
  });
  expect(rendered.labels).toEqual([
    "2023-01",
    "2023-03",
    "2023-02",
    "2023-04",
    "2023-05",
  ]);
  expect(rendered.type).toBe("piecewise");
  expect(rendered.pieces).toEqual([
    "<2%",
    "2–5%",
    "5–10%",
    "10–20%",
    "20–35%",
    "≥35%",
  ]);
  expect(rendered.color).toBe("#426fa3");
  expect(rendered.diagonal).toBe("#727981");
  await page.locator("#era-threshold").focus();
  await page.keyboard.press("End");
  await expect(page.locator("#era-threshold-value")).toHaveText("100%");
  const opacity = await page.locator("#eras-chart").evaluate((node) => {
    const chart = window.echarts.getInstanceByDom(node);
    return {
      comparison: chart
        .getModel()
        .getSeriesByIndex(0)
        .getData()
        .getItemVisual(0, "style").opacity,
      self: chart
        .getModel()
        .getSeriesByIndex(1)
        .getData()
        .getItemVisual(0, "style").opacity,
    };
  });
  expect(opacity).toEqual({ comparison: 0.16, self: 1 });
  expect(eraRequests).toBe(1);
  await expect(page.locator("#eras-table")).toContainText(
    "Below highlight threshold",
  );
  const point = await page
    .locator("#eras-chart")
    .evaluate((node) =>
      window.echarts
        .getInstanceByDom(node)
        .convertToPixel({ seriesIndex: 0 }, [2, 0]),
    );
  await page.locator("#eras-chart").scrollIntoViewIfNeeded();
  const rectangle = await page.locator("#eras-chart").boundingBox();
  await page.mouse.click(rectangle.x + point[0], rectangle.y + point[1]);
  await expect(page.locator("#era-comparison")).toContainText(
    "2023-02 ↔ 2023-01: 3.0%",
  );
  await expect(page.locator("#era-reference")).toHaveValue("2023-02");
  const download = page.waitForEvent("download");
  await page.locator('[data-csv="eras"]').click();
  const csv = await readFile(await (await download).path(), "utf8");
  expect(csv).toContain(
    '"Period ordering","Grouped by similarity (average linkage)"',
  );
  expect(csv).toContain('"Highlight minimum (%)","100"');
  const row = csv.split("\r\n").find((line) => line.startsWith('"2023-01",'));
  expect(row.split(",").slice(7)).toEqual([
    '"1"',
    '"0.2"',
    '"0.03"',
    '"0.01"',
    '"Not comparable"',
  ]);
  await page.reload();
  await expect(page.locator("#era-grouped")).toBeChecked();
  await expect(page.locator("#era-threshold")).toHaveValue("100");
  await expect(page.locator("#era-reference")).toHaveValue("2023-02");
  await expect(page.locator("#eras-table button").last()).toHaveText("2023-05");
  await expect(page.locator("#eras-table button").last()).toBeEnabled();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    .toBe(true);
  await page.screenshot({
    path: test.info().outputPath("grouped-eras-mobile.png"),
    fullPage: true,
  });
  await page.getByLabel("Group similar periods", { exact: true }).uncheck();
  expect(new URL(page.url()).searchParams.get("era_order")).toBe(
    "chronological",
  );
  expect(await page.locator("#eras-table button").allTextContents()).toEqual(
    labels,
  );
  const fractional = new URL(page.url());
  fractional.searchParams.set("era_min", "3.6");
  await page.goto(fractional.href);
  await expect(page.locator("#era-threshold")).toHaveValue("4");
  await expect(page.locator("#era-threshold-value")).toHaveText("4%");
});

test("a warm older asset cache cannot disable the new era controls", async ({
  page,
  context,
  baseURL,
}) => {
  await context.addCookies([
    { name: "legacy_assets", value: "1", url: baseURL },
  ]);
  await page.goto("/lastfm?legacy=1");
  await page.waitForFunction(
    () =>
      window.legacyExplorer &&
      window.legacyCharts &&
      window.legacyTables &&
      window.legacyEras,
  );
  await context.clearCookies();
  await page.goto("/lastfm?legacy=1&visit=2");
  // The server now serves current files at these URLs. Old markers prove the
  // browser still has the earlier, explicitly cacheable module graph.
  await page.waitForFunction(
    () =>
      window.legacyExplorer &&
      window.legacyCharts &&
      window.legacyTables &&
      window.legacyEras,
  );
  await unlock(page);
  await allTime(page);
  await page.getByRole("button", { name: "Time capsule", exact: true }).click();
  await expect(page.locator("#eras-table table")).toBeVisible();
  expect(
    await page.evaluate(() => [
      window.legacyExplorer,
      window.legacyCharts,
      window.legacyTables,
      window.legacyEras,
    ]),
  ).toEqual([undefined, undefined, undefined, undefined]);
  expect(
    await page
      .locator(".era-controls")
      .evaluate((node) => getComputedStyle(node).pointerEvents),
  ).toBe("auto");
  await page.getByLabel("Group similar periods", { exact: true }).check();
  await expect(page.locator("#era-view-description")).toContainText(
    "Periods are grouped",
  );
  expect(new URL(page.url()).searchParams.get("era_order")).toBe("grouped");
  await page.locator("#era-threshold").focus();
  await page.keyboard.press("End");
  await expect(page.locator("#era-threshold-value")).toHaveText("100%");
  expect(new URL(page.url()).searchParams.get("era_min")).toBe("100");
  expect(
    await page
      .locator("#eras-chart")
      .evaluate(
        (node) =>
          window.echarts.getInstanceByDom(node).getOption().visualMap[0].type,
      ),
  ).toBe("piecewise");
  await expect(page.locator("#eras-table")).toContainText(
    "Below highlight threshold",
  );
});

test("library bridge keeps name evidence, source dates, CSV and history navigation", async ({
  page,
}) => {
  const failures = [];
  page.on("pageerror", (error) => failures.push(error.message));
  await unlock(page);
  await allTime(page);
  await page
    .getByRole("button", { name: "Library bridge", exact: true })
    .click();
  await expect(page.locator("#library-table table")).toBeAttached();
  await expect(page.locator("#library-source")).toContainText(
    "Saved albums · ready",
  );
  await expect(page.locator("#library-source")).toContainText("published");
  await expect(page.locator("#library-chart canvas")).toHaveCount(1);
  const libraryBounds = await page.locator("#library-chart").boundingBox();
  expect(libraryBounds.height).toBeGreaterThan(200);
  await page.screenshot({
    path: test.info().outputPath("library-bridge.png"),
    fullPage: true,
  });
  await expect(page.locator("#library-table")).toContainText(
    "One exact name candidate",
  );
  await expect(page.locator("#library-table")).toContainText(
    "Multiple name candidates",
  );
  await page.locator("#library-status").selectOption("ambiguous");
  await page
    .locator("#library-filters")
    .getByRole("button", { name: "Apply", exact: true })
    .click();
  await expect(page.locator("#library-table")).not.toContainText(
    "No exact name match",
  );
  await expect(page.locator("#library-table a")).toHaveCount(2);
  await expect(page).toHaveURL(/library_status=ambiguous/);
  await page.locator("#library-kind").selectOption("track");
  const downloading = page.waitForEvent("download");
  await page.locator("#library-export").click();
  const downloaded = await downloading;
  const csv = await readFile(await downloaded.path(), "utf8");
  expect(csv).toContain('"Collection","Saved albums"');
  await page.locator("#library-kind").selectOption("album");
  expect(csv).toContain("Library snapshot");
  expect(csv).toContain("Current page 1");
  expect(csv).toContain("ambiguous");
  expect(csv).toContain("spotify:album:");
  await page.reload();
  await expect(page.locator("#library-status")).toHaveValue("ambiguous");
  await expect(page.locator("#library-table table")).toBeAttached();
  await page
    .locator("#library-table")
    .getByRole("button", { name: "Record 2", exact: false })
    .first()
    .click();
  await expect(page.locator("#detail")).toBeVisible();
  await expect(page.locator("#detail-title")).toHaveText("Record 2");
  await page.locator("#close-detail").click();
  await page.locator("#library-kind").selectOption("artist");
  await page.locator("#library-status").selectOption("all");
  await page
    .locator("#library-filters")
    .getByRole("button", { name: "Apply", exact: true })
    .click();
  await expect(page.locator("#library-source")).toContainText(
    "Followed artists · missing",
  );
  await expect(page.locator("#library-table")).toContainText(
    "Collection unavailable",
  );
  await page.locator("#library-kind").selectOption("track");
  await page.locator("#library-status").selectOption("name_match");
  await page
    .locator("#library-filters")
    .getByRole("button", { name: "Apply", exact: true })
    .click();
  await expect(page.locator("#library-table")).toContainText("=formula");
  expect(await page.evaluate(() => window.musicNameExecuted)).toBeUndefined();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    .toBe(true);
  expect(failures).toEqual([]);
});

test("unavailable collection service preserves history and can recover", async ({
  page,
}) => {
  await unlock(page);
  await allTime(page);
  await page.route("**/lastfm/analytics/library/status*", (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ detail: "Collection service unavailable" }),
    }),
  );
  await page
    .getByRole("button", { name: "Library bridge", exact: true })
    .click();
  await expect(page.locator("#library-message")).toContainText(
    "Your listening history is still available",
  );
  await expect(page.locator("#metric-plays")).toHaveText("781");
  await expect(page.locator("#library-export")).toBeDisabled();
  await page.unroute("**/lastfm/analytics/library/status*");
  await page.locator("#library-refresh").click();
  await expect(page.locator("#library-table table")).toBeAttached();
});

test("tag atlas reconciles coverage, exports applied metadata and fetches only on request", async ({
  page,
}) => {
  const failures = [];
  page.on("pageerror", (error) => failures.push(error.message));
  await unlock(page);
  await allTime(page);
  await page
    .getByRole("button", { name: "Tags & genres", exact: true })
    .click();
  await expect(page.locator("#tag-coverage")).toContainText("312 of 781");
  await expect(page.locator("#tag-progress")).toContainText("idle");
  await expect(page.locator("#tags-chart canvas")).toHaveCount(1);
  expect(
    (await page.locator("#tags-chart").boundingBox()).height,
  ).toBeGreaterThan(200);
  await page.screenshot({
    path: test.info().outputPath("tag-atlas.png"),
    fullPage: true,
  });
  await page.locator("#tag-per-artist").selectOption("1");
  await page
    .getByRole("button", { name: "Apply tag filters", exact: true })
    .click();
  await expect(page).toHaveURL(/tags_per_artist=1/);
  await expect(page.locator("#workspace")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await page.locator("#tag-filter").selectOption("unknown");
  await page
    .getByRole("button", { name: "Apply tag filters", exact: true })
    .click();
  await expect(page.locator("#tag-artists-table")).toContainText(
    "Looked up · no tags",
  );
  await expect(page.locator("#tag-artists-table")).not.toContainText(
    "Available tags",
  );
  const downloading = page.waitForEvent("download");
  await page.getByText("Monthly allocation table", { exact: true }).click();
  await page.locator('[data-csv="tags"]').click();
  const csv = await readFile(await (await downloading).path(), "utf8");
  expect(csv).toContain("Metadata snapshot");
  expect(csv).toContain("Leading tag per artist");
  expect(csv).toContain("Unknown / no tags");
  await page.reload();
  await expect(page.locator("#tag-per-artist")).toHaveValue("1");
  await expect(page.locator("#tag-filter")).toHaveValue("unknown");
  await expect(page.locator("#tag-artists-table table")).toBeAttached();
  await page.locator("#tag-fetch").click();
  await expect(page.locator("#tag-progress")).toContainText("complete", {
    timeout: 15000,
  });
  await expect(page.locator("#tag-coverage")).toContainText("625 of 781");
  await page.locator("#tag-filter").selectOption("");
  await page
    .getByRole("button", { name: "Apply tag filters", exact: true })
    .click();
  await expect(page.locator("#tag-artists-table")).toContainText("onerror");
  expect(await page.locator("#tag-artists-table img").count()).toBe(0);
  expect(await page.evaluate(() => window.musicNameExecuted)).toBeUndefined();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    .toBe(true);
  expect(failures).toEqual([]);
});

test("tag chart modes preserve an active lookup and ignore errors from an earlier view", async ({
  page,
}) => {
  await unlock(page);
  await allTime(page);
  const cached = page.waitForResponse("**/lastfm/analytics/tags/status");
  const tagTab = page.getByRole("button", {
    name: "Tags & genres",
    exact: true,
  });
  await tagTab.click();
  const cachedStatus = await (await cached).json();
  const cachedProgress = `${cachedStatus.state} · ${cachedStatus.completed}/${cachedStatus.total}`;
  const running = {
    ...cachedStatus,
    state: "running",
    completed: 1,
    total: 3,
    message: "Sample batch running.",
  };
  await expect(page.locator("#tag-progress")).toContainText(cachedProgress);
  let batchActive = true;
  await page.route("**/lastfm/analytics/tags/refresh?**", (route) =>
    route.fulfill({ json: running }),
  );
  await page.route("**/lastfm/analytics/tags/status", (route) =>
    batchActive ? route.fulfill({ json: running }) : route.continue(),
  );
  const originalTable = await page
    .locator("#tag-artists-table table")
    .elementHandle();
  await page.locator("#tag-fetch").click();
  await expect(page.locator("#tag-progress")).toContainText("running · 1/3");
  await page.locator("#tag-display").selectOption("share");
  await expect(page.locator("#tag-progress")).toContainText("running · 1/3");
  await expect(page.locator("#tag-cancel")).toBeEnabled();
  expect(await originalTable.evaluate((table) => table.isConnected)).toBe(true);

  await page.evaluate(() => {
    const fetchTag = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const response = await fetchTag(input, options);
      if (!String(input).endsWith("/tags/cancel")) return response;
      const readBody = response.json.bind(response);
      response.json = async () => {
        const body = await readBody();
        setTimeout(() => {
          window.previousTagResponseHandled = true;
        });
        return body;
      };
      return response;
    };
  });
  let release;
  const previous = new Promise((resolve) => {
    release = resolve;
  });
  await page.route("**/lastfm/analytics/tags/cancel", async (route) => {
    await previous;
    await route.fulfill({
      status: 503,
      json: { detail: "Older cancel failed." },
    });
  });
  const sent = page.waitForRequest("**/lastfm/analytics/tags/cancel");
  await page.locator("#tag-cancel").click();
  await sent;
  batchActive = false;
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await tagTab.click();
  await expect(page.locator("#tag-progress")).toContainText(cachedProgress);
  release();
  await page.waitForFunction(() => window.previousTagResponseHandled);
  await expect(page.locator("#tag-progress")).toContainText(cachedProgress);
});

test("tag metadata expiry retries independently and outage preserves historical totals", async ({
  page,
}) => {
  await unlock(page);
  await allTime(page);
  let rejected = false;
  await page.route("**/lastfm/analytics/tags?*", async (route) => {
    if (!rejected) {
      rejected = true;
      await route.fulfill({
        status: 409,
        headers: { "X-Listening-Conflict": "tags" },
        contentType: "application/json",
        body: JSON.stringify({ detail: "Tag metadata version expired." }),
      });
    } else await route.continue();
  });
  await page
    .getByRole("button", { name: "Tags & genres", exact: true })
    .click();
  await expect(page.locator("#tag-artists-table table")).toBeAttached();
  await expect(page.locator("#metric-plays")).toHaveText("781");
  await page.unroute("**/lastfm/analytics/tags?*");
  await page.route("**/lastfm/analytics/tags/status", (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ detail: "Cache unavailable" }),
    }),
  );
  await page
    .getByRole("button", { name: "Apply tag filters", exact: true })
    .click();
  await expect(page.locator("#tag-progress")).toContainText(
    "listening history remains available",
  );
  await expect(page.locator("#metric-plays")).toHaveText("781");
  await expect(page.locator('[data-csv="tags"]')).toBeDisabled();
});

test("artist atlas maps only single-country evidence and keeps source-aware exports and controls", async ({
  page,
}) => {
  const failures = [];
  page.on("pageerror", (error) => failures.push(error.message));
  await unlock(page);
  await allTime(page);
  await page.getByRole("button", { name: "Artist map", exact: true }).click();
  await expect(page.locator("#origin-coverage")).toContainText("313 of 781");
  await expect(page.locator("#origins-chart canvas")).toHaveCount(1);
  await expect(page.locator("#origin-progress")).toContainText("idle");
  await page.screenshot({
    path: test.info().outputPath("artist-atlas.png"),
    fullPage: true,
  });
  await page
    .getByRole("combobox", { name: "Map values", exact: true })
    .selectOption("artists");
  await expect(page).toHaveURL(/origin_metric=artists/);
  await page.locator("#origins-chart").scrollIntoViewIfNeeded();
  const point = await page
    .locator("#origins-chart")
    .evaluate((node) =>
      window.echarts
        .getInstanceByDom(node)
        .convertToPixel({ seriesIndex: 0 }, [-52, -10]),
    );
  const box = await page.locator("#origins-chart").boundingBox();
  await page.mouse.click(box.x + point[0], box.y + point[1]);
  await expect(page).toHaveURL(/origin_country=BR/);
  await expect(page.locator("#origin-artists-table")).toContainText("Alpha");
  await expect(page.locator("#origin-artists-table")).not.toContainText("Béta");
  await page
    .getByRole("combobox", { name: "Country evidence", exact: true })
    .selectOption("");
  await page
    .getByRole("combobox", { name: "Artist evidence", exact: true })
    .selectOption("ambiguous");
  await page
    .getByRole("button", { name: "Apply map filters", exact: true })
    .click();
  await expect(page.locator("#origin-artists-table")).toContainText("Delta");
  await expect(page.locator("#origin-artists-table")).toContainText(
    "Multiple name candidates",
  );
  const downloading = page.waitForEvent("download");
  await page
    .getByRole("button", {
      name: "Export country artist page CSV",
      exact: true,
    })
    .click();
  const csv = await readFile(await (await downloading).path(), "utf8");
  expect(csv).toContain("MusicBrainz exact-name artist search");
  expect(csv).toContain("ambiguous");
  expect(csv).toContain("o1-");
  expect(csv).toContain("Current page 1; 1 matching artists");
  await page.reload();
  await expect(page.locator("#origin-artists-table")).toContainText("Delta");
  await expect(
    page.getByRole("combobox", { name: "Map values", exact: true }),
  ).toHaveValue("artists");
  await page
    .getByRole("combobox", { name: "Artist evidence", exact: true })
    .selectOption("all");
  await page
    .getByRole("button", { name: "Apply map filters", exact: true })
    .click();
  const link = page.locator("#origin-artists-table a").first();
  await expect(link).toHaveAttribute(
    "href",
    /^https:\/\/musicbrainz\.org\/artist\/[a-f0-9-]{36}$/,
  );
  await page.route(
    "**/lastfm/analytics/origins/status",
    (route) => route.fulfill({ status: 503, json: { detail: "Busy" } }),
    { times: 1 },
  );
  await page
    .getByRole("button", { name: "Load all missing artists", exact: true })
    .click();
  await expect(page.locator("#origin-progress")).toContainText(
    "Checking again",
  );
  const evidence = await page
    .locator("#origin-artists-table table")
    .elementHandle();
  await page
    .getByRole("combobox", { name: "Map values", exact: true })
    .selectOption("plays");
  await expect(page).toHaveURL(/origin_metric=plays/);
  await expect(page.locator("#origin-progress")).toContainText(
    "Checking again",
  );
  expect(await evidence.evaluate((table) => table.isConnected)).toBe(true);
  await expect(page.locator("#origin-progress")).toContainText("complete", {
    timeout: 10000,
  });
  await expect(page.locator("#origin-coverage")).toContainText("339 of 781");
  await page.getByRole("button", { name: "Alpha", exact: true }).click();
  await expect(page.locator("#detail")).toBeVisible();
  await page.locator("#close-detail").click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    .toBe(true);
  const ratio = await page.locator("#origins-chart").evaluate((node) => {
    const chart = window.echarts.getInstanceByDom(node);
    const a = chart.convertToPixel({ seriesIndex: 0 }, [-52, -10]);
    const b = chart.convertToPixel({ seriesIndex: 0 }, [-51, -9]);
    return Math.abs((b[0] - a[0]) / (b[1] - a[1]));
  });
  expect(ratio).toBeCloseTo(1, 4);
  expect(await page.evaluate(() => window.musicNameExecuted)).toBeUndefined();
  expect(failures).toEqual([]);
});

test("artist metadata expiry and missing map outlines preserve history and table evidence", async ({
  page,
}) => {
  await page.route("**/lastfm/assets/world-110m-v1.geojson", (route) =>
    route.fulfill({ status: 503, body: "unavailable" }),
  );
  let expired = false;
  await page.route("**/lastfm/analytics/origins?*", async (route) => {
    if (!expired) {
      expired = true;
      await route.fulfill({
        status: 409,
        headers: { "X-Listening-Conflict": "origins" },
        contentType: "application/json",
        body: JSON.stringify({ detail: "Expired country metadata" }),
      });
      return;
    }
    await route.continue();
  });
  await unlock(page);
  await allTime(page);
  await page.getByRole("button", { name: "Artist map", exact: true }).click();
  await expect(page.locator("#origin-coverage")).toContainText("of 781");
  await expect(page.locator("#origins-chart")).toContainText(
    "Map outlines are unavailable",
  );
  await expect(
    page.getByRole("button", { name: "Download artist map PNG", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", {
      name: "Export all country counts CSV",
      exact: true,
    }),
  ).toBeEnabled();
  await expect(page.locator("#metric-plays")).toHaveText("781");
  await page.route("**/lastfm/analytics/origins/status", (route) =>
    route.fulfill({ status: 503, body: "unavailable" }),
  );
  await page
    .getByRole("button", { name: "Apply map filters", exact: true })
    .click();
  await expect(page.locator("#origin-coverage")).toContainText(
    "metadata unavailable",
  );
  await expect(page.locator("#metric-plays")).toHaveText("781");
  await expect(
    page.getByRole("button", {
      name: "Export all country counts CSV",
      exact: true,
    }),
  ).toBeDisabled();
});
