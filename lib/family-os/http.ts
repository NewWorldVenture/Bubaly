// What the family OS routes answer. Only what the asking member needs: the
// message, the plan's state and the times offered. No other member's busy time
// or calendar detail is ever in a response.
import type { DecideResult, RequestResult } from './chief-of-staff';

export function requestResponse(result: RequestResult) {
  return {
    status: result.status,
    message: result.message,
    workflowId: result.workflow.id,
    ...(result.status === 'awaiting_approval'
      ? { approval: { id: result.approval.id, title: result.approval.title, options: result.approval.options.map((o) => o.label), expiresAt: result.approval.expiresAt } }
      : {}),
  };
}

export function decideResponse(result: DecideResult) {
  if (result.status === 'error') return { status: result.status, message: result.message };
  return {
    status: result.status,
    message: result.message,
    workflowId: result.workflow.id,
    ...(result.status === 'completed' ? { event: { id: result.event.id, title: result.event.title, startsAt: result.event.startsAt, endsAt: result.event.endsAt } } : {}),
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);

export function parseRequestBody(body: unknown): { text: string } | null {
  const text = (body as { text?: unknown } | null)?.text;
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  return trimmed && trimmed.length <= 2000 ? { text: trimmed } : null;
}

export function parseDecisionBody(body: unknown): { decision: 'approve' | 'reject'; option?: number } | null {
  const o = (body ?? {}) as { decision?: unknown; option?: unknown };
  if (o.decision !== 'approve' && o.decision !== 'reject') return null;
  if (o.option === undefined) return { decision: o.decision };
  return Number.isInteger(o.option) && (o.option as number) >= 0 && (o.option as number) <= 2 ? { decision: o.decision, option: o.option as number } : null;
}
