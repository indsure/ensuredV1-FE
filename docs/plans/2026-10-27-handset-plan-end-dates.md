# Give hand-set Agent accounts an end date (2026-10-27)

Tier: T2 (money + plan access + shared prod/beta Supabase).
Status 2026-10-27: DONE for the one external account. Step 1 found 2 accounts. Mandeep Rathee (monthly)
set to 2026-11-26 23:59 IST by the founder in Supabase. Nikhil Mhaskar (internal, annual) left with no
end date on purpose. Reminders: founder WhatsApps by hand. No code changed.

## Goal
Every advisor account set to `plan = 'agent'` by hand (no Cashfree order, `plan_expires_at IS NULL`)
gets an end date, so /agent/plan shows "Active until <date>" instead of "No end date".

## What a date switches on (verified in code, E:/_wtpay)
1. **Drop to free 3 days after the date.** `planHousekeeping()` (payments.ts:490) moves any Agent
   account with `plan_expires_at` older than 3 days to `free`. Today these accounts are skipped
   because their date is NULL.
2. **No reminder emails.** `sendRenewalReminders()` (payments.ts:534) only looks at paid rows in
   `payment_orders`. Hand-set accounts have none, so they would drop to free with no warning.
3. **Monthly check refill if the cycle is annual.** `planHousekeeping()` adds 12 checks every IST
   month to Agent accounts with `billing_cycle = 'annual'` and a future date. With NULL they get
   nothing today, so a date can quietly start giving out checks.
4. **Renew works with it.** A Cashfree purchase extends from the current date when it is in the
   future (payments.ts:316), so paying early never loses days.
5. OCR refill (index.ts:223) uses `billing_cycle` only, not the date. No change.

## Steps
1. **List the accounts (read-only, founder runs in Supabase SQL editor).**
   ```sql
   SELECT a.id, a.email, a.full_name, a.plan, a.billing_cycle, a.created_at,
          c.balance AS checks_left,
          (SELECT count(*) FROM payment_orders p
            WHERE p.account_id = a.id AND p.status = 'paid') AS paid_orders
     FROM agents a LEFT JOIN agent_credits c ON c.agent_id = a.id
    WHERE lower(a.plan) = 'agent' AND a.plan_expires_at IS NULL
    ORDER BY a.created_at;
   ```
   Expect about 5 rows. If any row has `paid_orders > 0`, stop: that is a failed grant, not a
   hand-set account.
2. **Founder decides** the date per account, the cycle, and the reminder route (see Decisions).
3. **Set the dates (founder runs, one transaction, by id).**
   ```sql
   BEGIN;
   UPDATE agents SET plan_expires_at = '<YYYY-MM-DD> 23:59:59+05:30', billing_cycle = '<monthly|annual>'
    WHERE id IN ('<id1>', '<id2>') AND lower(plan) = 'agent' AND plan_expires_at IS NULL
   RETURNING id, email, plan_expires_at, billing_cycle;
   -- row count must equal the number of ids, else ROLLBACK
   COMMIT;
   ```
   The `plan_expires_at IS NULL` guard means a re-run or a Cashfree grant in between is never overwritten.
4. **Reminders** per the decision (manual WhatsApp, or the code change below).
5. **Verify:** sign in as one account, /agent/plan shows "Active until <date>". Re-run step 1
   query: zero rows (or only the ones meant to stay open-ended).
6. **Undo, if needed:** `UPDATE agents SET plan_expires_at = NULL WHERE id IN (...)` restores
   today's behaviour exactly (also reset `billing_cycle` to the value from step 1).

## Optional code change (only if Decision 3 = automatic reminders)
Extend `sendRenewalReminders()` to also remind Agent accounts whose date comes from `agents`
with no paid order. Needs two marker columns on `agents` (migration 030, shared DB, so it hits prod),
a test in payments.test.ts, and an EC2 backend deploy via a new .bat. Not worth it for ~5 accounts.

## Critique (Seven Sins pass, inline)
- Silent downgrade (Unhappy path): covered by step 4; without it the advisor loses access with no warning.
- Free checks leak: covered by asking monthly vs annual per account.
- Wrong target: memory says all 5 "paid" advisors were internal. If so, this mostly sets an end
  date on the founder's own or test accounts, which will then drop to free. Confirm per row.
- Blast radius: shared Supabase, so beta and prod change together. No code ships unless option chosen.
- Claims: the payment email says "We will remind you before your plan ends". Hand-set accounts
  never got that email, so no promise is broken, but step 4 keeps it honest in spirit.
- Out of scope, flag only: Agency accounts and consumers with `plan = 'paid'` and no `paid_until`
  have the same "no end date" state.

## Decisions (founder)
1. End date: one date for all, or per account? Which date(s)?
2. Cycle per account: monthly (no free checks) or annual (+12 checks each month until the date)?
3. Reminders: WhatsApp them yourself, or build automatic reminders (migration + deploy)?
4. Include Agency accounts / consumers with no end date too, or Agent only?
