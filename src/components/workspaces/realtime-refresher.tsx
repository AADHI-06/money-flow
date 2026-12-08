"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { createClient } from "@/lib/supabase/client";

const DEBOUNCE_MS = 400;

/**
 * Near-real-time updates for a shared workspace (ADR 0005 §7). Joins the
 * private Broadcast channel `workspace:<id>`, which Realtime authorizes per
 * member from the database policy. Messages carry only which kind of record
 * changed, never data: on any message the page re-renders on the server,
 * which re-reads everything through RLS. A reconnect also refreshes, to pick
 * up anything missed while offline.
 */
export function RealtimeRefresher({ workspaceId }: { workspaceId: string }) {
  const router = useRouter();

  useEffect(() => {
    const supabase = createClient();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let joinedBefore = false;
    let cancelled = false;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => router.refresh(), DEBOUNCE_MS);
    };

    const channel = supabase.channel(`workspace:${workspaceId}`, {
      config: { private: true },
    });
    channel.on("broadcast", { event: "change" }, refresh);

    void (async () => {
      // Private channels authorize with the user's access token.
      await supabase.realtime.setAuth();
      if (cancelled) return;
      channel.subscribe((status) => {
        if (status !== "SUBSCRIBED") return;
        if (joinedBefore) refresh();
        joinedBefore = true;
      });
    })();

    return () => {
      cancelled = true;
      clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [workspaceId, router]);

  return null;
}
