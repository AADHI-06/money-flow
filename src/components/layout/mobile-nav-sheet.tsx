"use client";

import { Menu } from "lucide-react";
import { type MouseEvent, type ReactNode, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";

/**
 * Slide-out navigation for tablet and mobile widths. The nav tree is rendered
 * on the server and passed in as children; the sheet closes after any link
 * inside it is activated.
 */
export function MobileNavSheet({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);

  function handleClick(event: MouseEvent<HTMLDivElement>) {
    if (event.target instanceof Element && event.target.closest("a")) {
      setOpen(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        render={<Button variant="ghost" size="icon" aria-label="Open navigation" />}
      >
        <Menu aria-hidden />
      </SheetTrigger>
      <SheetContent side="left" className="w-72 gap-0">
        <SheetHeader className="border-b">
          <SheetTitle>Navigation</SheetTitle>
          <SheetDescription className="sr-only">
            Move between dashboards and finance sections.
          </SheetDescription>
        </SheetHeader>
        {/* Delegated close: links inside stay natively keyboard-operable. */}
        <div className="overflow-y-auto p-3" onClick={handleClick}>
          {children}
        </div>
      </SheetContent>
    </Sheet>
  );
}
