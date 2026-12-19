/** Types for scripts/db-backup-core.mjs (used by its tests). */
export type Query = (
  sql: string,
  params?: unknown[],
) => Promise<Record<string, unknown>[]>;

export interface BackupHeader {
  format: "money-flow-backup";
  version: number;
  createdAt: string;
  fingerprint: string | null;
  migrations: string[] | null;
  counts: Record<string, number>;
}

export declare const FORMAT: "money-flow-backup";
export declare const VERSION: number;
export declare function backupTables(query: Query): Promise<string[]>;
export declare function createBackup(
  query: Query,
  options?: { fingerprint?: string | null; now?: Date },
): Promise<string>;
export declare function parseBackup(text: string): {
  header: BackupHeader;
  tables: { table: string; rows: string }[];
};
export declare function restoreBackup(
  query: Query,
  text: string,
): Promise<{ tables: number; rows: number }>;
