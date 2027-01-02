import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/web/theme.css", import.meta.url), "utf8");
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const tokens = (block: string) => new Map(Array.from(block.matchAll(/--aw-([a-z0-9-]+):\s*(#[0-9a-f]{6});/gi), ([, name, value]) => [name!, value!]));
const light = tokens(css.match(/:root\s*\{([^}]+)}/)![1]!);
const dark = tokens(css.match(/:root\[data-theme="dark"\]\s*\{([^}]+)}/)![1]!);

function luminance(color: string) {
  const weights = [0.2126, 0.7152, 0.0722];
  return [...color.slice(1).matchAll(/../g)].map(([channel], i) => {
    const value = Number.parseInt(channel, 16) / 255;
    return weights[i]! * (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  }).reduce((total, component) => total + component, 0);
}

const contrast = (fg: string, bg: string) => {
  const [low, high] = [luminance(fg), luminance(bg)].sort((a, b) => a - b);
  return (high! + 0.05) / (low! + 0.05);
};

it("matches the boot canvas fallback to each production palette", () => {
  expect(html).toContain(`var(--aw-workspace, ${light.get("workspace")}); color-scheme: light`);
  expect(html).toContain(`var(--aw-workspace, ${dark.get("workspace")}); color-scheme: dark`);
});

const textPairs = [
  ["ink", "canvas"], ["ink", "workspace"], ["ink", "selection"], ["secondary", "canvas"], ["secondary", "sidebar"],
  ["muted", "workspace"], ["muted", "canvas"], ["muted", "reader"], ["muted", "well"], ["muted", "hover"],
  ["accent", "selected"], ["accent", "unread"], ["accent", "unread-hover"], ["reference", "reference-bg"],
  ["on-action", "action"], ["on-action", "action-hover"], ["on-accent", "accent"], ["on-tooltip", "tooltip"],
  ["on-danger-action", "danger-action"], ["on-danger-action", "danger-action-hover"],
  ["active", "active-bg"], ["success", "success-bg"], ["attention", "attention-bg"], ["danger", "danger-bg"],
  ...Array.from({ length: 8 }, (_, i) => [`tag-${i}`, `tag-bg-${i}`]),
];

describe.each([["light", light], ["dark", dark]] as const)("%s semantic palette", (_name, palette) => {
  it("keeps representative text and solid feedback at WCAG AA contrast", () => {
    for (const [foreground, background] of textPairs) {
      expect(contrast(palette.get(foreground!)!, palette.get(background!)!), `${foreground} on ${background}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps important control boundaries and focus visible", () => {
    for (const [foreground, background] of [["focus", "canvas"], ["focus", "selected"], ["focus", "sidebar"], ["control-line", "canvas"]] as const) {
      expect(contrast(palette.get(foreground)!, palette.get(background)!), `${foreground} on ${background}`).toBeGreaterThanOrEqual(3);
    }
  });
});
