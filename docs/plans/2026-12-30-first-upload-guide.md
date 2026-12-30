# First upload guide and advisor popup (consumer /app)

**Goal.** A new consumer signs in, is shown how to upload a policy, uploads it, and is asked right
then whether they want a free call from an advisor.

**Why.** Founder tested production on 2026-12-30 and did not notice the advisor question. The saved
answer was "later", 70 seconds after the upload: the question had opened as a strip at the bottom of the report.
It was easy to miss.

## Flow
1. Empty portfolio: welcome popup, then step 1 (policy type) and step 2 (upload box). Can be skipped.
2. Upload accepted: centred popup with "Yes, call me" and "No thanks", and a large cross that means "later".
3. The report opens when the popup, and the request form if used, is closed.

Unchanged: the server's ask-once rule, the consent tick box, and the strip on the report for people
not asked at upload. Website only: no SQL, no server change.

## Claims
| Shown | Source |
|---|---|
| Free, licensed advisor, no obligation | existing `advprompt.d` |
| Reading usually takes about a minute | existing `pf.usually_minute` |
| A clear photo also works | the upload box accepts images |
| "No calls unless you ask" (was "No calls, no spam") | the button in ConnectAgentDialog, which is the consent (2026-12-30-advisor-gets-report.md) |

## Unhappy paths checked (browser run against a fake server, 1280 and 375 px)
Skip then refresh, outside tap, close, failed reading while the popup is open, plan limit reached,
already answered, upload made before sign-up, report finishing while the form is being filled.

## Undo
Revert the commit. Nothing is stored except the existing answer.

## Added 2026-12-30: premium upgrade offer
Founder: offer free-plan users a premium account for talking to an advisor about their policy.
- Given by hand: admin app, Consumers, set the person to "Premium free for 1 year". It ends by itself (planHousekeeping).
- "4 health policy checks a year", "Room for 12 more" come from the paid limits in routes.ts.
- Tied to the call, never to buying a policy, and the popup says so.
- Founder decided 2026-12-30: 1 year.
