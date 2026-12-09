"use server";

import { revalidatePath } from "next/cache";

import { createClient } from "@/lib/supabase/server";

import { formError, type FormState, formSuccess } from "./form-state";
import { profileSchema } from "./profile";
import { toFieldErrors } from "./schemas";
import { requireUser } from "./session";
import { logEvent } from "@/lib/log";

/**
 * Updates the caller's own profile. The user id comes from the verified
 * session, never from the form; RLS and column grants restrict the update to
 * display_name / timezone / preferences on the caller's own row.
 */
export async function updateProfileAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser();

  const parsed = profileSchema.safeParse({
    displayName: formData.get("displayName") ?? "",
    timezone: formData.get("timezone") ?? "",
  });
  if (!parsed.success) return formError(undefined, toFieldErrors(parsed.error));

  const supabase = await createClient();
  const { error } = await supabase
    .from("profiles")
    .update({ display_name: parsed.data.displayName, timezone: parsed.data.timezone })
    .eq("id", user.id);

  if (error) {
    if (error.code === "22023") {
      return formError(undefined, { timezone: "Choose a valid timezone." });
    }
    logEvent("error", "Profile update failed", { code: error.code });
    return formError("Could not save your profile. Please try again.");
  }

  revalidatePath("/settings");
  return formSuccess("Profile saved.");
}
