import { Hourglass } from "lucide-react";
import type { ReactNode } from "react";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

interface PlaceholderPanelProps {
  phase: number;
  title?: string;
  children?: ReactNode;
}

/** Marks a screen or section whose functionality ships in a later roadmap phase. */
export function PlaceholderPanel({
  phase,
  title = "Not built yet",
  children,
}: PlaceholderPanelProps) {
  return (
    <Card className="border-dashed bg-transparent shadow-none ring-0">
      <CardHeader className="flex flex-row items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <Hourglass className="size-4" aria-hidden />
        </span>
        <div className="flex flex-col gap-1">
          <CardTitle>{title}</CardTitle>
          <CardDescription>
            Planned for Phase {phase} of the development roadmap. No data is shown or
            stored yet.
          </CardDescription>
        </div>
      </CardHeader>
      {children ? (
        <CardContent className="text-sm text-muted-foreground">{children}</CardContent>
      ) : null}
    </Card>
  );
}
