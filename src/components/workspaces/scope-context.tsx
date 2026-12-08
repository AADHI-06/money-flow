"use client";

import { createContext, type ReactNode, useContext } from "react";

/**
 * Which workspace client forms act in. Personal screens use the default
 * (no id: the server resolves the caller's Personal workspace); Duo and Group
 * screens wrap their content in <ScopeProvider>. The id is only a hint: every
 * action re-checks membership and role on the server, and the database
 * checks again.
 */
interface ScopeValue {
  workspaceId: string | null;
  base: string;
}

const ScopeContext = createContext<ScopeValue>({ workspaceId: null, base: "" });

export function ScopeProvider({
  workspaceId,
  base,
  children,
}: ScopeValue & { children: ReactNode }) {
  return <ScopeContext value={{ workspaceId, base }}>{children}</ScopeContext>;
}

export function useScope(): ScopeValue {
  return useContext(ScopeContext);
}

/** Hidden form field naming the workspace (omitted for Personal). */
export function ScopeField() {
  const { workspaceId } = useScope();
  return workspaceId ? (
    <input type="hidden" name="workspaceId" value={workspaceId} />
  ) : null;
}
