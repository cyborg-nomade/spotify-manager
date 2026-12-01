import { expect, test } from "@playwright/test";
import { credentials, openCockpit, resetFixture } from "./cockpit-fixture.js";

async function seedCockpitChoices(request) {
  const paths = [
    "/commands/flush-requeue-for-a-dream?dry_run=true",
    "/commands/flush-new-kids?dry_run=true",
    "/commands/flush-slow-listening?dry_run=true",
    "/commands/new-year?dry_run=true",
  ];
  for (const path of paths) {
    const response = await request.post(path, credentials);
    expect(response.ok(), path).toBe(true);
  }
  const start = "/commands/flush-new-wine";
  const launched = await request.post(
    start + "?dry_run=true&no_discovery=true&choose_album_endpoints=false",
    credentials,
  );
  expect(launched.ok()).toBe(true);
  const { job_id: jobId } = await launched.json();
  const chosen = await request.post(start + "-jobs/" + jobId + "/choice", {
    ...credentials,
    data: { choice: "sample-next", request_id: null },
  });
  expect(chosen.ok()).toBe(true);
}

async function buttonLabelsOutsideFaces(page) {
  return page
    .locator("button:visible, a.cockpit-button:visible")
    .evaluateAll((buttons) => {
      const failures = [];
      for (const button of buttons) {
        const bounds = button.getBoundingClientRect();
        const style = getComputedStyle(button, "::before");
        const faceInset = (side) => Number.parseFloat(style[side]) || 0;
        const face = {
          left: bounds.left + faceInset("left"),
          right: bounds.right - faceInset("right"),
          top: bounds.top + faceInset("top"),
          bottom: bounds.bottom - faceInset("bottom"),
        };
        const text = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
        for (let node = text.nextNode(); node; node = text.nextNode()) {
          const label = node.textContent.trim();
          if (
            !label ||
            getComputedStyle(node.parentElement).visibility === "hidden"
          )
            continue;
          const range = document.createRange();
          const start = node.textContent.indexOf(label);
          range.setStart(node, start);
          range.setEnd(node, start + label.length);
          const outside = Array.from(range.getClientRects()).some(
            (rect) =>
              rect.left < face.left - 1 ||
              rect.right > face.right + 1 ||
              rect.top < face.top - 1 ||
              rect.bottom > face.bottom + 1,
          );
          if (outside) failures.push(label);
        }
      }
      return failures;
    });
}

for (const { label, touch, widths } of [
  { label: "touch", touch: true, widths: [320, 390, 768, 1024] },
  { label: "desktop", touch: false, widths: [320, 768, 1024, 1440] },
]) {
  test.describe(label, () => {
    test.use({ hasTouch: touch });

    test("cockpit button labels stay inside their visible faces", async ({
      page,
      request,
    }) => {
      await resetFixture(request);
      await seedCockpitChoices(request);
      await openCockpit(page);
      await expect(
        page.getByRole("button", { name: "Accept transfer" }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Accept album" }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Use this order" }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Use this plan" }),
      ).toBeVisible();
      const candidate = page.locator(
        "#newYearCard .track-match-options button",
      );
      await expect(candidate).toBeVisible();
      await candidate.locator(".new-wine-option-name").evaluate((name) => {
        name.textContent =
          "A very long studio release title with a complete archive of alternate recordings, arrangements, and live performances";
      });
      await page.evaluate(() => document.fonts.ready);
      for (const width of widths) {
        await page.setViewportSize({ width, height: 900 });
        expect(
          await buttonLabelsOutsideFaces(page),
          "labels at " + width + "px",
        ).toEqual([]);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBe(width);
      }
    });
  });
}
