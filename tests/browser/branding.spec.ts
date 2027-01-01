import { expect, test } from "@playwright/test";

test("memory editor unsaved content still blocks brand navigation", async ({ page }) => {
  await page.goto("/projects/P-000000000001");
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "记忆库" }).click();
  await page.getByRole("button", { name: "新建记忆" }).click();
  await page.getByLabel("标题", { exact: true }).fill("unsaved memory");
  const brand = page.locator(".brand-home");
  const href = await brand.getAttribute("href");
  expect(href).toBe("/");
  let leaveDialogs = 0;
  const pending = page.waitForEvent("dialog");
  page.on("dialog", () => { leaveDialogs++; });
  const box = (await brand.boundingBox())!;
  // The actual click falls on the backdrop, not the background link.
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const confirm = page.getByRole("alertdialog", { name: "放弃未保存的修改？" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "取消" }).click();
  expect(leaveDialogs).toBe(0);
  // Trigger a real document navigation to the brand destination, rather than
  // bypassing the modal's pointer protection by forcing a link click.
  const leave = page.evaluate(destination => location.assign(destination!), href);
  const dialog = await pending;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.dismiss();
  await leave;
  await expect(page).toHaveURL(/\/projects\/P-000000000001$/);
  await expect(page.getByLabel("标题", { exact: true })).toHaveValue("unsaved memory");
});

for (const language of ["zh", "en"]) test(`narrow touch activates the logo and wordmark ${language}`, async ({ browser }) => {
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL, viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true, locale: "zh-CN" });
  const page = await context.newPage();
  if (language === "en") await page.addInitScript(() => localStorage.setItem("pidone.language", "en"));
  for (const selector of [".brand-logo", ".brand-home > span:first-of-type"]) {
    await page.goto("/projects/P-000000000001");
    await page.locator(selector).tap();
    await expect(page).toHaveURL(/\/$/);
  }
  await context.close();
});

for (const language of ["zh", "en"] as const) for (const width of [1280, 360]) {
  test(`brand assets and header layout ${language} at ${width}px`, async ({ page }, info) => {
    if (language === "en") await page.addInitScript(() => localStorage.setItem("pidone.language", "en"));
    await page.setViewportSize({ width, height: 720 });
    const responses: { url: string; status: number }[] = [];
    page.on("response", response => responses.push({ url: response.url(), status: response.status() }));
    await page.goto("/projects/P-000000000001", { waitUntil: "networkidle" });
    const logo = page.locator(".project-header .brand-logo");
    const brand = page.locator(".project-header .brand > span").first();
    const project = page.locator(".project-header .current-project");
    const settings = page.getByRole("button", { name: language === "en" ? "Settings" : "设置", exact: true });
    await expect(brand).toHaveText("PiDone");
    const link = page.getByRole("link", { name: language === "en" ? "PiDone — Back to project home" : "PiDone — 返回项目首页" });
    await expect(link).toHaveAttribute("href", "/");
    const geometry = await link.evaluate(el => {
      const measure = (node: Element) => [node, ...node.querySelectorAll('.brand-logo, span:not(.brand-home-tip)')].map(item => { const r = item.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; });
      const before = measure(el);
      const staticBrand = document.createElement('div');
      staticBrand.className = 'brand';
      staticBrand.innerHTML = el.innerHTML;
      el.replaceWith(staticBrand);
      const after = measure(staticBrand);
      staticBrand.replaceWith(el);
      return { before, after };
    });
    expect(geometry.before).toEqual(geometry.after);
    await link.hover();
    await expect(page.locator(".brand-home-tip")).toBeVisible();
    await page.waitForTimeout(200);
    const highlight = await link.evaluate(el => {
      const probe = document.createElement("span");
      probe.style.color = getComputedStyle(el).getPropertyValue("--aw-selected");
      el.append(probe);
      const expected = getComputedStyle(probe).color;
      probe.remove();
      return { actual: getComputedStyle(el, "::before").backgroundColor, expected };
    });
    expect(highlight.actual).toBe(highlight.expected);
    await page.mouse.move(width - 1, 719);
    await expect(page.locator(".brand-home-tip")).toBeHidden();
    await page.keyboard.press("Tab");
    await expect(link).toBeFocused();
    await expect(page.locator(".brand-home-tip")).toBeVisible();
    await page.screenshot({ path: info.outputPath(`brand-focus-${width}.png`) });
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
    await page.locator(".project-slash").click();
    await expect(page).toHaveURL(/\/projects\/P-000000000001$/);
    const entry = page.locator(".current-project");
    await entry.click();
    const dialog = page.getByRole("dialog", { name: language === "en" ? "Project control panel" : "项目控制面板", exact: true });
    await expect(dialog).toBeVisible();
    const box = (await dialog.boundingBox())!;
    expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThan(2);
    await page.keyboard.press("Escape");
    await expect(entry).toBeFocused();
    await link.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator(".project-header .brand-home")).toHaveCount(0);
    const welcome = page.getByRole("dialog", { name: language === "en" ? "Welcome to PiDone" : "欢迎使用 PiDone" });
    await expect(welcome.or(page.getByRole("searchbox")).first()).toBeVisible();
    if (await welcome.isVisible()) await welcome.getByRole("button", { name: language === "en" ? "Set up later" : "稍后设置" }).click();
    const search = page.getByRole("searchbox");
    await search.fill("preserve query");
    await page.locator(".project-header .brand").click();
    await expect(search).toHaveValue("preserve query");
    await page.goBack();
    await expect(page).toHaveURL(/\/projects\/P-000000000001$/);
    await page.locator(language === "en" ? ".brand-home > span:first-of-type" : ".brand-home .brand-logo").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("searchbox")).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/projects\/P-000000000001$/);
  });
}
