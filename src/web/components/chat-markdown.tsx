import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { gfmTable } from "micromark-extension-gfm-table";
import { gfmTaskListItemFromMarkdown } from "mdast-util-gfm-task-list-item";
import { gfmTaskListItem } from "micromark-extension-gfm-task-list-item";
import { memo } from "react";
import ReactMarkdown, { type Components, type Options } from "react-markdown";
import type {} from "remark-parse"; // Types for the parser's extension lists.
import { useI18n } from "../i18n";
import { chatMessages as m } from "../i18n/chat.messages";

const remarkPlugins: NonNullable<Options["remarkPlugins"]> = [
  function remarkTables() {
    const data = this.data();
    (data.micromarkExtensions ??= []).push(gfmTable());
    (data.fromMarkdownExtensions ??= []).push(gfmTableFromMarkdown());
  },
];

const components: Components = {
  a: ({ node, ...props }) => <a {...props} target="_blank" rel="noreferrer" />,
  table: ({ node, ...props }) => (
    <div className="markdown-table-scroll">
      <table {...props} />
    </div>
  ),
};

const proposalPlugins: NonNullable<Options["remarkPlugins"]> = [
  ...remarkPlugins,
  function remarkTaskLists() {
    const data = this.data();
    (data.micromarkExtensions ??= []).push(gfmTaskListItem());
    (data.fromMarkdownExtensions ??= []).push(gfmTaskListItemFromMarkdown());
  },
];

export const ProposalMarkdown = memo(function ProposalMarkdown({ children }: { children: string }) {
  const { t } = useI18n();
  return <div className="markdown proposal-markdown">
    <ReactMarkdown remarkPlugins={proposalPlugins} components={{
      ...components,
      input: ({ node, ...props }) => <input {...props} aria-label={t(m, props.checked ? "proposalTaskDone" : "proposalTaskTodo")} />,
    }}>{children}</ReactMarkdown>
  </div>;
});

// Markdown's renderer inserts structural newlines between blocks. Preserve only
// source soft breaks as <br>, rather than applying pre-wrap to those separators.
type MarkdownNode = { type: string; value?: string; children?: MarkdownNode[] };

const userPlugins: NonNullable<Options["remarkPlugins"]> = [
  ...remarkPlugins,
  function preserveSoftBreaks() {
    return (tree) => {
      function visit(node: MarkdownNode) {
        if (!node.children) return;
        node.children = node.children.flatMap((child) => {
          if (child.type !== "text" || child.value === undefined || !child.value.includes("\n")) {
            visit(child);
            return [child];
          }
          return child.value.split("\n").flatMap((value, index) => [
            ...(index ? [{ type: "break" }] : []),
            ...(value ? [{ type: "text", value }] : []),
          ]);
        });
      }
      visit(tree);
    };
  },
];

type ScopeBlock = { type: string; tagName?: string; children?: unknown[]; properties?: Record<string, unknown> };

export const ScopeMarkdown = memo(function ScopeMarkdown({ children, bodyId, open }: { children: string; bodyId: string; open: boolean }) {
  return <div className="markdown scope-markdown">
    <ReactMarkdown remarkPlugins={remarkPlugins} components={components} rehypePlugins={[
      function groupScopeBody() {
        return (tree: { children: ScopeBlock[] }) => {
          // Only the first top-level rendered Markdown block can be the topic.
          // CommonMark already recognizes ATX and Setext; never split the source
          // or parse the title separately (e.g. links defined later still work).
          const first = tree.children[0];
          const topic = first?.type === "element" && /^h[1-6]$/.test(first.tagName ?? "") && first.children?.length ? first : null;
          if (topic) topic.properties = { ...topic.properties, dataScopeTopic: true };
          const body: ScopeBlock = {
            type: "element", tagName: "div", properties: { id: bodyId, hidden: !open, className: ["scope-reading"] },
            children: topic ? tree.children.slice(1) : tree.children,
          };
          tree.children = topic ? [topic, body] : [body];
        };
      },
    ]}>{children}</ReactMarkdown>
  </div>;
});

export const ChatMarkdown = memo(function ChatMarkdown({ children, user = false }: { children: string; user?: boolean }) {
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={user ? userPlugins : remarkPlugins} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  );
});
