import "server-only";

import { cache } from "react";

import { DEFAULT_TIMEZONE } from "@/config/app";
import { createClient } from "@/lib/supabase/server";

import { requireUser } from "./session";

/** The signed-in user's profile (RLS: own row only). Cached per request. */
export const getMyProfile = cache(async () => {
  const user = await requireUser();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("display_name, timezone")
    .eq("id", user.id)
    .maybeSingle();
  if (error) throw new Error("Failed to load profile");
  return {
    displayName: data?.display_name ?? null,
    timezone: data?.timezone ?? DEFAULT_TIMEZONE,
  };
});
