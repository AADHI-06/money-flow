/** Types for scripts/db-target.mjs (used by its unit tests). */
export type Target = "dev" | "staging" | "prod";
export declare const TARGETS: Record<Target, string>;
export declare function parseTargetArgs(argv: readonly string[]): {
  target: string | undefined;
  confirm: string | undefined;
  rest: string[];
};
export declare function projectRef(apiUrl: string): string | null;
export declare function fingerprint(ref: string): string;
export declare function checkTarget(input: {
  target: string | undefined;
  confirm?: string;
  env: Record<string, string | undefined>;
  expected: Record<string, string | null> | undefined;
  allowProd: boolean;
}): { ok: true; fingerprint: string } | { ok: false; error: string };
export declare function selectTarget(
  argv: readonly string[],
  options?: { allowProd?: boolean },
): { target: Target; rest: string[] };
