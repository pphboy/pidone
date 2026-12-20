import { CircleHelp } from "lucide-react";
import type { ChatSession } from "../../shared/contracts";
import { Avatar } from "./ui";
import { useI18n } from "../i18n";
import { miscMessages } from "../i18n/misc.messages";

/** Keep the selected context and session rows tied to the same actual actor. */
export function SessionAvatar({ session }: { session: ChatSession }) {
  const { t } = useI18n();
  const lead = session.taskLead;
  const name = session.target === "main" ? "Main" : lead?.name;
  const seed = session.target === "main" ? session.id : lead?.id;
  return seed ? (
    <span className="session-avatar" role="img" aria-label={t(miscMessages, "avatar", { name: name ?? "" })} title={name}>
      <Avatar seed={seed} small />
    </span>
  ) : (
    <span className="session-avatar unknown" role="img" aria-label={t(miscMessages, "unknownLead")} title={t(miscMessages, "unknownLead")}>
      <CircleHelp size={14} aria-hidden="true" />
    </span>
  );
}
