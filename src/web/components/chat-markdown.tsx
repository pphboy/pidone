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

export const ChatMarkdown = memo(function ChatMarkdown({ children }: { children: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={remarkPlugins} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  );
});
