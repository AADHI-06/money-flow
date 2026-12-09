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
  // Savings goals (ADR 0007).
  [
    /this deposit has been withdrawn from the goal/,
    "This deposit has been withdrawn from its savings goal. Reverse the withdrawal first.",
  ],
  // Splits and settlements (ADR 0006).
  [/you can only pay from your own accounts/, "Choose one of your own accounts."],
  [
    /only owners and admins can record an expense paid by another member/,
    "Only owners and admins can record an expense someone else paid.",
  ],
  [/the payer must be an active member/, "The payer must be an active member."],
  [
    /everyone in (the split|a split or settlement) must be (an active member|a member)/,
    "Everyone in the split must be an active member of this space.",
  ],
  [/choose 1 to 50 people/, "Choose 1 to 50 people to split with."],
  [/each person can appear only once/, "Each person can appear only once."],
  [/the shares must add up to the total/, "The shares must add up to the total exactly."],
  [/the percentages must add up to 100/, "The percentages must add up to 100%."],
  [/each percentage must be between/, "Each percentage must be between 0.01% and 100%."],
  [
    /each weight must be a whole number/,
    "Each share must be a whole number from 1 to 1000.",
  ],
  [/at least 1 paisa/, "Everyone in the split needs a share of at least ₹0.01."],
  [
    /only the payer can reverse a split expense paid from their personal account/,
    "Only the person who paid can reverse a split expense paid from their personal account.",
  ],
  [
    /members can only reverse split expenses they recorded/,
    "You can only reverse split expenses you recorded.",
  ],
  [/split expense is already reversed/, "This expense has already been reversed."],
  [
    /a split expense cannot be refunded/,
    "A split expense can't be refunded. Reverse it and record it again.",
  ],
  [
    /a settlement cannot be more than what is owed/,
    "That's more than is owed. Check the balances and try a smaller amount.",
  ],
  [/a settlement needs two different people/, "Choose two different people."],
  [
    /you can only record settlements you paid or received/,
    "You can only record settlements you paid or received.",
  ],
  [/you can only link your own side/, "You can only record your own side."],
  [
    /your side of this settlement is already linked/,
    "You've already recorded your side.",
  ],
  [/this settlement has been reversed/, "This settlement has been reversed."],
  [
    /only the person who recorded a settlement can reverse it/,
    "Only the person who recorded this settlement can reverse it.",
  ],
  [
    /a budget needs an overall limit or at least one category limit/,
    "Set an overall limit, a category limit, or both.",
  ],
  [
    /a monthly budget starts on the first day of a month/,
    "Choose the month the budget starts in.",
  ],
  [
    /a custom budget needs a start and end date/,
    "Choose a start and end date, at most 10 years apart.",
  ],
  [/the warning threshold must be between/, "Enter a warning threshold from 1 to 100%."],
  [/each category can appear only once/, "Each category can have only one limit."],
  [/budget categories must be expense categories/, "Choose expense categories only."],
  [/this budget is archived/, "This budget is archived."],
  [/(budget|goal) name must be 1 to 80/, "Use 1 to 80 characters for the name."],
  [/at most 50 category limits/, "Set at most 50 category limits."],
  [/this goal is not taking deposits/, "This goal is completed or archived."],
  [/choose one account to deposit from/, "Choose one account to deposit from."],
  [
    /(deposit from|withdraw to) a different account/,
    "Choose an account other than the one the goal is kept in.",
  ],
  [
    /a withdrawal cannot be more than the goal holds/,
    "That's more than this goal holds.",
  ],
  [/only an active goal can be changed/, "Only an active goal can be changed."],
  [/the target date is too far in the future/, "The target date is too far away."],
  [
    /a goal can only be completed or archived/,
    "A goal can only be completed or archived.",
  ],
  // Investments (ADR 0009).
  [/holding not found in this workspace/, "That holding isn't in this space."],
  [/this holding is archived/, "This holding is archived."],
  [/holding name must be 1 to 80/, "Use 1 to 80 characters for the name."],
  [/choose an asset class/, "Choose an asset class."],
  [/units must be more than zero/, "Enter more than zero units."],
  [/more units than this holding has/, "That's more units than this holding has."],
  [
    /the cost of them rounds to zero/,
    "That's too few units to sell: their cost rounds to less than ₹0.01.",
  ],
  [
    /sell or adjust this holding to zero units before archiving/,
    "Sell the remaining units before archiving this holding.",
  ],
  [/income must be a dividend or interest/, "Choose dividend or interest."],
  [/a reason of up to 200 characters is required/, "Say why the units changed."],
  [/the change in units must not be zero/, "Enter a change in units other than zero."],
  [/would leave fewer than zero units/, "That would leave fewer than zero units."],
  [
    /a holding with a cost cannot be adjusted to zero units/,
    "Record a sale instead: a holding with a cost can't be adjusted to zero units.",
  ],
  [
    /valuation date is missing or in the future/,
    "Choose a date that isn't in the future.",
  ],
  [/the value must be between zero/, "Enter a value from ₹0.00 upwards."],
  [/(fees|proceeds) cannot be negative/, "Amounts can't be negative."],
  [/investment account not found/, "Choose one of this space's investment accounts."],
  [/investment account is archived/, "That investment account is archived."],
  [/investment account must be one of/, "Choose an investment account."],
  [
    /idempotency key was already used for a different operation/,
    "Please reload the page and try again.",
  ],
  [/missing or in the future/, "Choose a date that isn't in the future."],
  [/(source|personal) account not found/, "Choose one of your own accounts."],
  [/(savings|destination) account not found/, "Choose one of this space's accounts."],
  [/(savings|destination) account is archived/, "That account is archived."],
  [/(source|personal) account is archived/, "That account is archived."],
  [/category is archived/, "That category is archived."],
  [/must match the line/, "Choose an expense category."],
  [/note must be at most 200/, "Use at most 200 characters for the note."],
  [/account not found or archived/, "One of the accounts is archived or unavailable."],
  [/must be one of/, "Choose a bank or cash account."],
  [/too far in the future/, "The date is too far in the future."],
];

export function friendlyWorkspaceError(message: string): string | null {
  return FRIENDLY.find(([re]) => re.test(message))?.[1] ?? null;
}
