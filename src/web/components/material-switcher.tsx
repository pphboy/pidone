import { useI18n, defineMessages } from "../i18n";
import { ReaderIcon } from "./reader-tools";
import { Maximize2, Minimize2, X } from "lucide-react";
import { Select } from "./ui";

const messages = defineMessages(
  { material: "阅读资料", expand: "放大阅读", restore: "还原阅读" },
  { material: "Reading material", expand: "Expand reader", restore: "Restore reader" },
);
export function MaterialSwitcher({ value, options, onChange, taskReader = false }: { value: string; options: { value: string; label: string }[]; onChange: (value: string) => void; taskReader?: boolean }) {
  const { t } = useI18n();
  if (options.length < 2) return null;
  const Control = taskReader ? Select : "select";
  return <Control className="material-switcher" aria-label={t(messages, "material")} title={taskReader ? options.find(option => option.value === value)?.label : undefined} value={value} onChange={event => onChange(event.currentTarget.value)}>{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</Control>;
}
export function prototypeMaterialLabels(items: { title: string; path: string }[]) {
  const labels = items.map(item => {
    const version = /-v(\d+)\/?$/.exec(item.path)?.[1];
    return version ? `${item.title} · v${version}` : item.title;
  });
  return labels.map((label, index) => labels.filter(other => other === label).length > 1 ? `${label} · ${items[index]!.path}` : label);
}
export function ReaderExpand({ expanded, onClick, dialog = false }: { expanded: boolean; onClick: () => void; dialog?: boolean }) {
  const { t } = useI18n();
  const Icon = expanded ? (dialog ? X : Minimize2) : Maximize2;
  return <ReaderIcon label={t(messages, expanded ? "restore" : "expand")} aria-haspopup={dialog && !expanded ? "dialog" : undefined} onClick={onClick} data-reader-expand><Icon size={16} aria-hidden="true" /></ReaderIcon>;
}
