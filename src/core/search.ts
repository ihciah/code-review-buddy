import type { Commit } from "./model";

export function matchesQuery(commit: Commit, query: string): boolean {
  const text = query.trim().toLowerCase();
  return (
    commit.sha.startsWith(text) ||
    commit.author.toLowerCase().includes(text) ||
    commit.message.toLowerCase().includes(text)
  );
}
