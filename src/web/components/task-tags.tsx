import { useState } from "react";
import { tagIdentity } from "../../shared/tags";
import { prioritizeTags, tagTone } from "../tags";
import { cn } from "./ui";
import { useI18n } from "../i18n";
import { workspaceMessages as m } from "../i18n/workspace.messages";

export const TAG_VISIBLE_LIMIT = 2;

const toneClass = (tag: string) => `tag-tone-${tagTone(tag)}`;

export function TaskTagList({
  tags,
  className,
}: {
  tags: string[] | undefined;
  className?: string;
}) {
  const { t } = useI18n();
  if (!tags?.length) return null;
  return (
    <div className={cn("task-tag-list", className)} aria-label={t(m, "taskTags")}>
      {tags.map((tag, index) => (
        <span
          className={cn("task-tag", toneClass(tag))}
          key={`${tagIdentity(tag)}-${index}`}
          data-tag={tag}
          title={tag}
        >
          {tag}
        </span>
      ))}
    </div>
  );
}

export function TaskTags({
  tags,
  search = "",
  selectedTag,
  onSelect,
}: {
  tags: string[] | undefined;
  search?: string;
  selectedTag: string | null;
  onSelect(tag: string): void;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  if (!tags?.length) return null;
  const hidden = Math.max(0, tags.length - TAG_VISIBLE_LIMIT),
    ordered = prioritizeTags(tags, search, selectedTag),
    visible = expanded ? ordered : ordered.slice(0, TAG_VISIBLE_LIMIT);
  return (
    <div className="task-tags" aria-label={t(m, "taskTags")}>
      {visible.map((tag) => {
        const selected =
          !!selectedTag && tagIdentity(selectedTag) === tagIdentity(tag);
        return (
          <button
            type="button"
            className={cn(
              "task-tag",
              "task-tag-filter",
              toneClass(tag),
              selected && "selected",
            )}
            key={tagIdentity(tag)}
            data-tag={tag}
            title={tag}
            aria-label={t(m, selected ? "unfilterTag" : "filterTag", { tag })}
            aria-pressed={selected}
            onClick={(event) => {
              event.stopPropagation();
              onSelect(tag);
            }}
          >
            {tag}
          </button>
        );
      })}
      {hidden > 0 && (
        <button
          type="button"
          className="task-tags-more"
          aria-expanded={expanded}
          aria-label={expanded ? t(m, "collapseTags") : t(m, "expandTags", { count: hidden })}
          onClick={(event) => {
            event.stopPropagation();
            setExpanded(!expanded);
          }}
        >
          {expanded ? t(m, "collapse") : `+${hidden}`}
        </button>
      )}
    </div>
  );
}
