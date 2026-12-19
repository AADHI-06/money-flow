/** Types for scripts/db-project.mjs (used by its unit tests and other scripts). */
export declare const ENV_FILE: string;
export declare function projectRef(apiUrl: string): string | null;
export declare function fingerprint(ref: string): string;
export declare function checkProject(input: {
  env: Record<string, string | undefined>;
  expected: string | null | undefined;
}): { ok: true; fingerprint: string } | { ok: false; error: string };
export declare function normalizeDbUrl(url: string): string;
export declare function selectProject(argv: readonly string[]): {
  rest: string[];
  fingerprint: string;
};
