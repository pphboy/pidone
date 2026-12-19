import type { Proposal } from "./contracts.js";

export function isActionSlug(value: string): boolean {
  const match = /^[a-z]+(?:-[a-z0-9]+)+$/.exec(value);
  return value.length <= 48 && !!match && match[0] === value;
}

export function isSemanticChangeName(value: string): boolean {
  const match = /^(.+)-([a-f0-9]{8})$/.exec(value);
  return !!match && match[0] === value && isActionSlug(match[1]!);
}

export function proposalTaskId(proposal: Proposal): string {
  return proposal.taskId ?? (proposal.review && isSemanticChangeName(proposal.review.changeName)
    ? `T-${proposal.review.changeName}` : `T-${proposal.id.slice(2)}`);
}
