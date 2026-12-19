# Bubaly Bot: household concierge architecture

Status: draft implementation, not a production release. Existing launch and migration holds still apply.

## Reuse, not replacement

| Concern | Existing source | Direction |
|---|---|---|
| Signed-in interface and legacy navigation | `app/(app)/home/page.tsx`, `components/concierge/ask-bubaly.tsx`, `components/modules/assistant-module.tsx` | Put Bubaly first; retain direct feature routes and existing conversation behavior during transition. |
| Auth and household identity | `lib/server/ai-access.ts`, `lib/services/scope.ts` | Resolve actor and active household from the authenticated request, never from prompt/body. |
| Durable member request | `app/api/ai/requests/route.ts`, `app/(app)/dashboard/concierge/run-actions.ts`, `lib/ai/runs/intake.ts` | Shared `submitBubalyMemberRequest` admission boundary for HTTP and server-action transports. Rate limits and parsing remain at the existing edges. |
| Plans, execution and evidence | `lib/ai/planner.ts`, `lib/ai/runs/executor.ts`, `lib/ai/runs/detail.ts`, `lib/ai/runs/verify.ts` | Use the app's persisted plan and run IDs, one approval and evidence path. An accepted request isn't a completed action. |
| Approvals and conflicts | `lib/trust/server.ts`, `app/api/ai/resolve-conflict/route.ts` | Conflict proposals are not writes; bind any effect to the user's scoped approval and verify afterward. |
| Existing streaming chat | `app/api/ai/route.ts` | Remains unchanged until it can share the durable path without losing streaming and private conversation behavior. |
| Shared household contact | `supabase/migrations/0214_family_contact_center.sql`, `app/(app)/dashboard/contact-center/page.tsx` | Reuse the one household contact pair and inbox. Bind verified intake to the shared concierge without broadcasting or sharing personal inboxes. |
| Specialist briefings | `lib/agents/roster.ts` | Static taxonomy today, not persisted bot identities. Keep explicit typed service delegation rather than a second planner. |

## Contract and boundaries

Adapt the existing intake, planner, and run contracts; do not accept actor authority, approvals, or completion claims from client-provided context. A transport can authenticate a member and carry chat or voice input into the same member intake. Phone and automation require a separately verified actor relationship before entering any corresponding workflow. Keep member-private history and authorized household work distinct. Only show completion after the effect and its independent readback are recorded.

First release slice: signed-in Ask → authorized grocery request → persisted plan/run → one verified grocery write → receipt in the original experience; repeating the same submission must not make another grocery entry. The current member admission change does not yet wire the new runtime or change database migrations.
