'use client';
import { useCallback, useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ADDRESS_COPY as copy } from '@/lib/bots/address-copy';

type Identity = { id: string; kind: 'email' | 'phone'; status: string; detail: string | null; address: string | null };
type Member = { id: string; name: string; role: string; canChange: boolean; identities: Identity[] };
type Addresses = { chiefOfStaff: { email: string | null; phone: string | null; phoneStatus: string }; members: Member[] };

const TONE: Record<string, 'success' | 'warning' | 'neutral' | 'danger'> = {
  active: 'success', provisioning: 'warning', requested: 'warning', demo: 'neutral', failed: 'danger',
};

/** Shows a status only as the server reports it: nothing reads as working until it is. */
function StatusBadge({ status }: { status: string }) {
  return <Badge tone={TONE[status] ?? 'neutral'}>{copy.status[status] ?? status}</Badge>;
}

export function BotAddresses() {
  const [data, setData] = useState<Addresses | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/bot/identities', { cache: 'no-store' });
      const body = await response.json();
      if (!response.ok || !body.ok) throw new Error('unavailable');
      setData(body);
    } catch {
      setProblem(copy.unavailable);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function act(key: string, payload: Record<string, string>) {
    setBusy(key);
    setProblem(null);
    try {
      const response = await fetch('/api/bot/identities', { method: 'POST',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.ok) setProblem(copy.errors[body.code] ?? copy.failed);
      await load();
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card className="mt-6 p-4">
      <CardHeader>
        <CardTitle>{copy.title}</CardTitle>
        <CardDescription>{copy.intro}</CardDescription>
      </CardHeader>
      {problem && <p role="alert" className="mt-2 text-sm text-danger">{problem}</p>}
      {!data ? (!problem && <p className="mt-2 text-sm text-muted">{copy.loading}</p>) : (
        <div className="mt-4 space-y-4">
          <section>
            <h3 className="font-medium">{copy.chiefOfStaff}</h3>
            <p className="text-sm">{data.chiefOfStaff.email ?? copy.noFamilyEmail}</p>
            <p className="text-sm">{data.chiefOfStaff.phone ?? copy.noFamilyPhone}</p>
          </section>
          {data.members.map(member => (
            <section key={member.id} className="border-t border-border pt-3">
              <h3 className="font-medium">{member.name}</h3>
              {(['email', 'phone'] as const).map(kind => {
                const identity = member.identities.find(item => item.kind === kind);
                return (
                  <div key={kind} className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                    <span className="w-14 text-muted">{kind === 'email' ? copy.email : copy.phone}</span>
                    <span>{identity?.address ?? copy.none}</span>
                    {identity && <StatusBadge status={identity.status} />}
                    {identity?.detail && <span className="text-muted">{identity.detail}</span>}
                    {member.canChange && (identity ? (
                      <Button size="sm" variant="ghost" loading={busy === identity.id}
                        onClick={() => act(identity.id, { action: 'release', identityId: identity.id })}>{copy.release}</Button>
                    ) : (<>
                      <Button size="sm" variant="outline" loading={busy === `${member.id}:${kind}:demo`}
                        onClick={() => act(`${member.id}:${kind}:demo`, { action: 'request', memberId: member.id, kind, mode: 'demo' })}>{copy.tryDemo}</Button>
                      <Button size="sm" variant="secondary" loading={busy === `${member.id}:${kind}:live`}
                        onClick={() => act(`${member.id}:${kind}:live`, { action: 'request', memberId: member.id, kind, mode: 'live' })}>{copy.requestReal}</Button>
                    </>))}
                  </div>
                );
              })}
              {!member.canChange && <p className="mt-1 text-xs text-muted">{copy.parentManages}</p>}
            </section>
          ))}
        </div>
      )}
    </Card>
  );
}
