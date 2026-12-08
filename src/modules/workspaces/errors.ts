/**
 * Database messages from the shared-workspace and contribution functions
 * that are safe and useful to show as-is (ADR 0005). Anything not listed
 * becomes a generic message, so internal details never reach the browser.
 */
const FRIENDLY: [RegExp, string][] = [
  [/not authorized for this workspace/, "You do not have permission to do that here."],
  [/this workspace is closed/, "This space is closed. Nothing new can be recorded."],
  [/confirm your email address first/, "Confirm your email address first."],
  [
    /a Duo has room for one partner/,
    "A Duo has room for one partner. Revoke the pending invitation or remove a member first.",
  ],
  [
    /already has a pending invitation/,
    "This email already has a pending invitation. Resend it instead.",
  ],
  [/too many pending invitations/, "Too many pending invitations. Revoke some first."],
  [
    /you cannot invite someone with that role/,
    "You cannot invite someone with that role.",
  ],
  [/enter a valid email address/, "Enter a valid email address."],
  [
    /this invitation is invalid or has expired/,
    "This invitation is invalid or has expired.",
  ],
  [/this invitation is no longer open/, "This invitation is no longer open."],
  [
    /this invitation was sent to a different email address/,
    "This invitation was sent to a different email address. Sign in with that address to accept it.",
  ],
  [/you are already a member/, "You are already a member of this space."],
  [/you cannot manage this invitation/, "You cannot manage this invitation."],
  [
    /you can only manage members with a lower role/,
    "You can only manage members with a lower role than yours.",
  ],
  [/you cannot assign that role/, "You cannot assign that role."],
  [
    /you cannot change your own membership/,
    "You cannot change your own membership here.",
  ],
  [/member not found in this workspace/, "That person is not a member of this space."],
  [
    /transfer ownership to another member before leaving/,
    "Transfer ownership to another member before leaving.",
  ],
  [/choose another active member as the new owner/, "Choose another active member."],
  [/the new owner must be an active member/, "The new owner must be an active member."],
  [/name must be 1 to 100 characters/, "Use 1 to 100 characters for the name."],
  // Contributions.
  [/you can only contribute from your own accounts/, "Choose one of your own accounts."],
  [
    /only owners and admins can record a contribution for another member/,
    "Only owners and admins can record a contribution for another member.",
  ],
  [
    /the contributor must be an active member/,
    "The contributor must be an active member.",
  ],
  [
    /only the contributor can reverse a contribution from their personal account/,
    "Only the contributor can reverse a contribution made from their personal account.",
  ],
  [
    /members can only reverse their own contributions/,
    "You can only reverse contributions you made.",
  ],
  [/contribution is already reversed/, "This contribution has already been reversed."],
  [/account not found or archived/, "One of the accounts is archived or unavailable."],
  [/must be one of/, "Choose a bank or cash account."],
  [/too far in the future/, "The date is too far in the future."],
];

export function friendlyWorkspaceError(message: string): string | null {
  return FRIENDLY.find(([re]) => re.test(message))?.[1] ?? null;
}
