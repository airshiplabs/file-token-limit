export type Mode = "--staged" | "--all" | "--pr" | "--push";
export type Format = "text" | "json" | "github";
export interface Violation {
  path: string;
  bytes: number;
  maximum: number;
}
export function check(base: string, tree: string, limit: number, ignoreFile?: string): Violation[];
export function prBase(parents: readonly string[], base: string, prHead?: string): string;
export function resolveRange(mode?: Mode, base?: string, prHead?: string): [string, string];
export function parseIgnoreFile(content: string): string[];
export function matchesPattern(path: string, pattern: string): boolean;
export function formatErrors(errors: readonly Violation[], format?: Format): string;
export function escapeWorkflowCommandValue(value: string): string;
export function escapeWorkflowCommandProperty(value: string): string;
