"use client";

import { Check, ChevronsUpDown, Plus } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { WORKSPACE_CONTEXT_LABELS } from "@/config/navigation";
import type { WorkspaceType } from "@/lib/permissions/roles";

export interface SwitcherWorkspace {
  id: string;
  type: WorkspaceType;
  name: string;
  closed: boolean;
}

function hrefFor(w: SwitcherWorkspace): string {
  return w.type === "personal" ? "/personal" : `/spaces/${w.id}`;
}

/**
 * Switches between the caller's workspaces (docs/UI_UX_GUIDELINES.md §3).
 * The current one comes from the URL: /spaces/<id> is that Duo or Group,
 * anything else is Personal. Switching is navigation only; every page
 * re-checks membership on the server.
 */
export function WorkspaceSwitcher({ workspaces }: { workspaces: SwitcherWorkspace[] }) {
  const pathname = usePathname();
  const spaceId = /^\/spaces\/([^/]+)/.exec(pathname)?.[1];
  const current =
    workspaces.find((w) => (spaceId ? w.id === spaceId : w.type === "personal")) ??
    workspaces.find((w) => w.type === "personal");
  const groups: { type: WorkspaceType; items: SwitcherWorkspace[] }[] = (
    ["personal", "duo", "group"] as const
  )
    .map((type) => ({ type, items: workspaces.filter((w) => w.type === type) }))
    .filter((g) => g.items.length > 0);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex w-full items-center gap-3 rounded-lg border bg-background px-3 py-2 text-left text-sm outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50">
        {/* Named by its text, so the name contains the visible label (WCAG 2.5.3). */}
        <span className="sr-only">Switch workspace. Current: </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-xs text-muted-foreground">
            {WORKSPACE_CONTEXT_LABELS[current?.type ?? "personal"]} workspace
          </span>
          <span className="truncate font-medium">{current?.name ?? "Personal"}</span>
        </span>
        <ChevronsUpDown className="size-4 text-muted-foreground" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="min-w-56">
        {groups.map((g, i) => (
          <DropdownMenuGroup key={g.type}>
            {i > 0 ? <DropdownMenuSeparator /> : null}
            <DropdownMenuLabel>{WORKSPACE_CONTEXT_LABELS[g.type]}</DropdownMenuLabel>
            {g.items.map((w) => (
              <DropdownMenuItem key={w.id} render={<Link href={hrefFor(w)} />}>
                <span className="min-w-0 flex-1 truncate">
                  {w.name}
                  {w.closed ? (
                    <span className="text-muted-foreground"> · closed</span>
                  ) : null}
                </span>
                {w.id === current?.id ? <Check aria-label="Current" /> : null}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem render={<Link href="/duo" />}>
          <Plus aria-hidden />
          New Duo
        </DropdownMenuItem>
        <DropdownMenuItem render={<Link href="/group" />}>
          <Plus aria-hidden />
          New Group
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
