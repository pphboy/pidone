import { expect, test } from "@playwright/test";

for (const width of [1280, 360]) {
  test(`brand assets and header layout at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 720 });
    const responses: { url: string; status: number }[] = [];
    page.on("response", response => responses.push({ url: response.url(), status: response.status() }));
    await page.goto("/projects/P-000000000001", { waitUntil: "networkidle" });
    const logo = page.locator(".project-header .brand-logo");
    const brand = page.locator(".project-header .brand span");
    const project = page.locator(".project-header .current-project");
    const settings = page.getByRole("button", { name: "设置", exact: true });
    await expect(brand).toHaveText("PiDone");
    await expect(project).toBeVisible();
    await expect(project).not.toHaveText("");
    await expect(settings).toBeVisible();
    const image = await logo.evaluate(async (el: HTMLImageElement) => {
      await el.decode();
      const rect = el.getBoundingClientRect();
      return { src: el.currentSrc, naturalWidth: el.naturalWidth, naturalHeight: el.naturalHeight, width: rect.width, height: rect.height };
    });
    expect(image.width).toBe(25);
    expect(image.height).toBe(25);
    expect(image.naturalWidth).toBeGreaterThan(0);
    expect(image.naturalHeight).toBeGreaterThan(0);
    const icon = await page.locator('link[rel~="icon"]').evaluate((el: HTMLLinkElement) => el.href);
    expect(icon).toBe(image.src);
    expect(new URL(icon).origin).toBe(new URL(page.url()).origin);
    const imageResponse = await page.request.get(image.src);
    expect(imageResponse.ok()).toBe(true);
    expect((await imageResponse.body()).length).toBeLessThanOrEqual(4096);
    for (const item of [logo, brand, project, settings]) await expect(item).toBeInViewport();
    const boxes = await Promise.all([logo, brand, project, settings].map(item => item.boundingBox()));
    for (let i = 1; i < boxes.length; i++) expect(boxes[i]!.x).toBeGreaterThanOrEqual(boxes[i - 1]!.x + boxes[i - 1]!.width - 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(responses.some(response => response.url === image.src && response.status === 200)).toBe(true);
    expect(responses.some(response => response.url.includes("pidone-logo.jpg"))).toBe(false);
    expect(responses.every(response => new URL(response.url).origin === new URL(page.url()).origin)).toBe(true);
    await info.attach("first-screen-responses.json", { body: JSON.stringify(responses, null, 2), contentType: "application/json" });
    await page.screenshot({ path: info.outputPath(`header-${width}.png`) });
  });
}
