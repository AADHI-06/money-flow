import { cn } from "@/lib/utils";
import { formatPaise, type Paise } from "@/lib/money/paise";
import { amountSign, EVENT_EFFECT, type EventType } from "@/modules/transactions/model";

/**
 * Amount with an explicit sign and a screen-reader label, so meaning never
 * depends on colour alone (docs/UI_UX_GUIDELINES.md §5).
 */
export function AmountText({
  paise,
  eventType,
  reversed = false,
  className,
}: {
  paise: Paise;
  eventType: EventType;
  reversed?: boolean;
  className?: string;
}) {
  const sign = amountSign(eventType);
  const effect = EVENT_EFFECT[eventType];
  const srLabel =
    effect === "income"
      ? "income"
      : effect === "expense"
        ? "expense"
        : effect === "refund"
          ? "refund"
          : "transfer or adjustment";
  return (
    <span
      className={cn(
        "font-mono tabular-nums",
        effect === "income" || effect === "refund"
          ? "text-emerald-700 dark:text-emerald-400"
          : "text-foreground",
        reversed && "text-muted-foreground line-through",
        className,
      )}
    >
      <span className="sr-only">{srLabel} </span>
      {sign}
      {formatPaise(paise)}
      {reversed ? <span className="sr-only"> (reversed)</span> : null}
    </span>
  );
}
