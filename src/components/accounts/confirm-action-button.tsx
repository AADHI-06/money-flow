"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { ScopeField } from "@/components/workspaces/scope-context";

/**
 * Two-step confirmation for high-impact actions (docs/UI_UX_GUIDELINES.md §5).
 * Submits `action` with a hidden `id` only after the user confirms.
 */
export function ConfirmActionButton({
  action,
  id,
  label,
  confirmLabel,
  description,
  itemName,
}: {
  action: (formData: FormData) => Promise<void>;
  id: string;
  label: string;
  confirmLabel: string;
  description: string;
  itemName: string;
}) {
  const [confirming, setConfirming] = useState(false);

  if (!confirming) {
    return (
      <Button
        variant="ghost"
        size="sm"
        onClick={() => setConfirming(true)}
        aria-label={`${label} ${itemName}`}
      >
        {label}
      </Button>
    );
  }

  return (
    <form
      action={action}
      className="flex flex-wrap items-center gap-2"
      role="group"
      aria-label={`Confirm: ${label} ${itemName}`}
    >
      <input type="hidden" name="id" value={id} />
      <ScopeField />
      <span className="text-xs text-muted-foreground">{description}</span>
      <Button type="submit" variant="destructive" size="sm">
        {confirmLabel}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => setConfirming(false)}
      >
        Cancel
      </Button>
    </form>
  );
}
