import { z } from "zod";

/*
 * Boundary validation for shared-workspace actions (ADR 0005). The database
 * functions validate everything again and decide authorization.
 */

const idempotencyKey = z.uuid({ error: "Please reload the page and try again." });
const memberId = z.uuid({ error: "Invalid member." });

export const workspaceNameSchema = z
  .string()
  .trim()
  .min(1, "Enter a name.")
  .max(100, "Use at most 100 characters.");

export const createSpaceSchema = z.object({
  type: z.enum(["duo", "group"], { error: "Choose Duo or Group." }),
  name: workspaceNameSchema,
  idempotencyKey,
});

export const renameSpaceSchema = z.object({ name: workspaceNameSchema });

export const invitationSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .transform((v) => (v.length === 0 ? null : v))
    .refine(
      (v) => v === null || z.email().safeParse(v).success,
      "Enter a valid email address, or leave it empty for an open link.",
    ),
  role: z.enum(["admin", "member"], { error: "Choose a role." }),
});

export const changeRoleSchema = z.object({
  userId: memberId,
  role: z.enum(["admin", "member"], { error: "Choose a role." }),
});

export const memberSchema = z.object({ userId: memberId });

/** Invitation tokens: URL-safe base64 from create_invitation, never logged. */
export const invitationTokenSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{40,64}$/, "This invitation link is not valid.");
