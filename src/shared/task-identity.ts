import type { Proposal } from "./contracts.js";

export const ACTION_SLUG_MAX_LENGTH = 32;

function validActionSlug(value: string, maxLength: number): boolean {
  return value.length <= maxLength && /^[a-z]+(?:-[a-z0-9]+)+$/.exec(value)?.[0] === value;
}

export function isActionSlug(value: string): boolean {
  return validActionSlug(value, ACTION_SLUG_MAX_LENGTH);
}

export function isSemanticChangeName(value: string): boolean {
  const match = /^(.+)-([a-f0-9]{6}|[a-f0-9]{8})$/.exec(value);
  // Eight-digit names keep the limit in effect when their drafts were prepared.
  return !!match && match[0] === value && validActionSlug(match[1]!, match[2]!.length === 8 ? 48 : ACTION_SLUG_MAX_LENGTH);
}

export function proposalTaskId(proposal: Proposal): string {
  return proposal.taskId ?? (proposal.review && isSemanticChangeName(proposal.review.changeName)
    ? `T-${proposal.review.changeName}` : `T-${proposal.id.slice(2)}`);
}
