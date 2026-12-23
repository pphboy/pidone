// Synthetic scope text for the controlled SDK. Not real-model evidence.
export const scopeSamples = {
  zh: {
    title: "统一 Piwork Desktop 的界面字重",
    conclusion: "采用原型 A v1，覆盖整个 Desktop，而不只调整截图中的工作区。",
    requirements: "字重规则",
    coverage: "覆盖范围",
    exclusions: "不改什么",
    checks: "如何验收",
    lastCheck: "对比最近打开和表格中的同一 Work，确认标题层次清楚，没有新增裁切或错位。",
    shortTitle: "修正导出提示",
    shortBody: "将「已提交」改为「已导出」，保留原有行为。",
  },
  en: {
    title: "Unify interface weights in Piwork Desktop",
    conclusion: "Use prototype A v1 across Desktop, not just the workspace in the screenshot.",
    requirements: "Weight rules",
    coverage: "What is in scope",
    exclusions: "What stays unchanged",
    checks: "How to verify",
    lastCheck: "Compare the same Work in Recent and in the table. Check hierarchy, clipping and alignment.",
    shortTitle: "Fix export feedback",
    shortBody: "Change “Submitted” to “Exported” without changing the export behavior.",
  },
} as const;

export type ScopeLanguage = keyof typeof scopeSamples;
export const oldScopeFirstLine = "先保留原有规则，不改变主题。";
export const oldScopeNestedHeading = "列表中的标题不是评审主题";

export function scopeSample(language: ScopeLanguage, variant: "long" | "short" | "legacy") {
  const s = scopeSamples[language];
  if (variant === "legacy") return `> ## 引用中的标题不是评审主题\n\n${oldScopeFirstLine}\n\n- ### ${oldScopeNestedHeading}\n\n  保留列表正文。\n\n## 后出现的标题也不提升\n\n最后一行旧记录。`;
  if (variant === "short") return `${s.shortTitle}\n===================\n\n${s.shortBody}`;
  const sections = language === "zh" ? [
    `## ${s.requirements}\n\n- **600** 仅用于页面和弹窗主标题，例如「工作区」「关于 Piwork」。\n- **400** 用于其余自有界面文字，包括品牌、分区标题、侧栏、表头和列表名称、状态、按钮、表单、菜单和共享侧面板。\n- 选中、悬停和展开时不再加粗，继续用现有底色和图标区分状态。`,
    `## ${s.coverage}\n\nCore 托管与 CLI 共用的 Desktop，包括启动与连接、工作区、Work 内的聊天、文件、服务管理和独立窗口，以及设置、首次配置和操作记录。\n\n统一共享样式，排查页面局部覆盖、浏览器默认加粗和延迟加载的设置样式。`,
    `## ${s.exclusions}\n\n保留字体家族、字号、配色、布局和交互。聊天中的 Markdown 强调、代码、文件原文和内嵌应用仍按原样显示。`,
    `## ${s.checks}\n\n1. 全量核查生产界面的字重来源，重建 Core 与 CLI，运行相关回归测试。\n2. 用真实浏览器核对代表页面最终字重和截图，覆盖中英文、浅深色、宽窄屏和长文本。\n3. ${s.lastCheck}`,
  ] : [
    `## ${s.requirements}\n\n- **600** applies only to page and dialog titles, such as Workspace and About Piwork.\n- **400** applies elsewhere in the first-party interface: brand, section labels, sidebar, tabs, recent items, tables, lists, status, menus, buttons, forms and shared side panels.\n- Selection, hover and expansion keep their existing background and icon cues, without adding weight.`,
    `## ${s.coverage}\n\nCover the Desktop shared by managed Core and CLI: startup and connection, workspace, chat, files, services, separate windows, settings, setup and activity history.\n\nUse shared styles and check page overrides, default bold text and styles loaded later.`,
    `## ${s.exclusions}\n\nKeep the font family, sizes, colors, layout and interaction. Preserve chat Markdown emphasis, code, original file text and embedded apps.`,
    `## ${s.checks}\n\n1. Audit font weights in the production interface, rebuild Core and CLI and run regressions.\n2. Inspect computed weights and capture screenshots in a real browser, including Chinese and English, light and dark, wide and narrow, and long text.\n3. ${s.lastCheck}`,
  ];
  // The reference resolves against the complete source, even when the title is the only visible block.
  return `# [${s.title}][product] ##\n\n${s.conclusion}\n\n${sections.join("\n\n")}\n\n[product]: https://example.com/piwork`;
}

export const wideScopeMarkdown = `${"UnbrokenInterfaceIdentifier".repeat(14)}\n\n| Surface | Check |\n| --- | --- |\n| Workspace | ${"WideTableCell".repeat(25)} |\n\n\`\`\`text\n${"wide-code-".repeat(40)}\n\`\`\``;
