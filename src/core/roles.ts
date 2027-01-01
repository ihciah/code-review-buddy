/** Kinds of code, by what it does for the change or the functionality that is explained. */
export const ROLES = ["core", "supporting", "plumbing", "contract", "test"] as const;

export type Role = (typeof ROLES)[number];
