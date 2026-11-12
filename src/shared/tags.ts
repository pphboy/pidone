import { z } from "zod";

export const tagLimits = { count: 10, nameLength: 40 } as const;

// Keep tag identity independent of display spelling: trim, NFC, then
// case-fold for comparison and stable colors.
const controlCharacters = /[\u0000-\u001f\u007f-\u009f]/;

export function normalizeTagName(value: string) {
  return value.normalize("NFC").trim();
}

export function tagIdentity(value: string) {
  return normalizeTagName(value).toLowerCase();
}

export function tagNameProblem(value: string): string | null {
  const name = normalizeTagName(value);
  if (!name) return "标签名称不能为空";
  if (controlCharacters.test(name)) return "标签名称包含控制字符";
  if ([...name].length > tagLimits.nameLength)
    return `标签名称最多 ${tagLimits.nameLength} 个字符`;
  return null;
}

// Preserve the first spelling and its position; merge later identities.
export function normalizeTagList(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const value of values) {
    const name = normalizeTagName(value);
    const identity = name.toLowerCase();
    if (seen.has(identity)) continue;
    seen.add(identity);
    tags.push(name);
  }
  return tags;
}

export const tagListSchema = z
  .array(z.string())
  .max(tagLimits.count, `最多 ${tagLimits.count} 个标签`)
  .superRefine((values, context) => {
    values.forEach((value, index) => {
      const problem = tagNameProblem(value);
      if (problem) context.addIssue({ code: "custom", message: problem, path: [index] });
    });
  });
