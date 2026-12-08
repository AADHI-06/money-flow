import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge";
import { WORKSPACE_CONTEXT_LABELS, type WorkspaceContext } from "@/config/navigation";

interface PageHeaderProps {
  title: string;
  description?: string;
  context?: WorkspaceContext;
  actions?: ReactNode;
}

export function PageHeader({ title, description, context, actions }: PageHeaderProps) {
  return (
    <div className="flex flex-col gap-4 pb-6 sm:flex-row sm:items-end sm:justify-between">
      <div className="flex flex-col gap-2">
        {context ? (
          <Badge variant="outline" className="text-muted-foreground">
            <span className="sr-only">Workspace context: </span>
            {WORKSPACE_CONTEXT_LABELS[context]}
          </Badge>
        ) : null}
        <h1 className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl">
          {title}
        </h1>
        {description ? (
          <p className="max-w-2xl text-sm text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}
