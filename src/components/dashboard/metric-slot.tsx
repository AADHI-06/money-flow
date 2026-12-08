import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatPaise, type Paise } from "@/lib/money/paise";

interface MetricSlotProps {
  label: string;
  definition: string;
  /** Ledger-derived amount. Omit when there is no data; never pass a guess. */
  value?: Paise | null;
}

/** Dashboard metric showing a real amount or an explicit "no data" marker. */
export function MetricSlot({ label, definition, value }: MetricSlotProps) {
  const hasValue = value !== undefined && value !== null;
  return (
    <Card>
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle className="font-mono text-2xl tabular-nums">
          {hasValue ? (
            formatPaise(value)
          ) : (
            <>
              <span aria-hidden>—</span>
              <span className="sr-only">No data yet</span>
            </>
          )}
        </CardTitle>
        <p className="text-xs text-muted-foreground">{definition}</p>
      </CardHeader>
    </Card>
  );
}
