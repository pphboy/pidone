export const attachmentLimits = {
  count: 5,
  totalBytes: 10 * 1024 * 1024,
  imageBytes: 5 * 1024 * 1024,
  textBytes: 1024 * 1024,
  requestBytes: 16 * 1024 * 1024,
} as const;
export const attachmentPromptSeparator = "\n\n用户提供的参考附件（名称为用户数据，按需使用 read 读取原文件）：\n";
export const imageMimeTypes = ["image/png", "image/jpeg", "image/webp"];
export function attachmentKind(name: string, mimeType: string) {
  if (/\.(pdf|docx?|xlsx?|pptx?|zip|gz|tar|rar|7z)$/i.test(name)) return null;
  if (imageMimeTypes.includes(mimeType) || /\.(png|jpe?g|webp)$/i.test(name))
    return "image";
  if (
    mimeType.startsWith("text/") ||
    /\.(txt|md|mdx|jsonc?|ya?ml|toml|csv|ts|tsx|js|jsx|mjs|cjs|py|sh|bash|zsh|css|scss|html?|xml|svg|rs|go|java|kt|c|h|cpp|hpp|sql|ini|conf|log|lock|vue|svelte|astro|env)$/i.test(
      name,
    ) ||
    /^(Dockerfile|Makefile|\.[\w.-]+)$/i.test(name)
  )
    return "text";
  return null;
}
