'use client';

// Family Knowledge Graph — the reasoning substrate. Models the household as typed
// entities linked by typed edges, so the AI (and the family) can reason across
// relationships: trace how two things connect, and see the blast radius when
// something changes. 100% Supabase + family-scoped. The heavy lifting lives in the
// pure, tested engine at lib/graph/reason.ts.
import { useMemo, useRef, useState } from 'react';
import {
  Network, GitBranch, Zap, Users, Plus, ArrowRight, Sparkles, Route,
} from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { readAllAsQuery } from '@/lib/supabase/read-all';
import { describeDbError } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { Modal } from '@/components/ui/modal';
import { Input, Field, Select } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { SkeletonList, ErrorState } from '@/components/ui/states';
import { PageHeader } from '@/components/app/page-header';
import { cn } from '@/lib/utils/cn';
import {
  buildIndex, neighbours, findPath, describePath, propagateImpact, hubs,
  type Graph, type GraphEntity, type EntityKind,
} from '@/lib/graph/reason';
import { projectTwinAction } from '@/app/(app)/dashboard/graph/twin-actions';
import type { Tables } from '@/lib/database.types';
import { usePlural, useTranslations } from '@/components/i18n/locale-provider';

type EntityRow = Tables<'graph_entities'>;
type EdgeRow = Tables<'graph_edges'>;

/** The ceilings loadFamilyGraph reads the same tables to (lib/reasoning/context.ts). */
const GRAPH_ENTITY_MAX = 4000;
const GRAPH_EDGE_MAX = 8000;

const KINDS: EntityKind[] = ['person', 'activity', 'place', 'org', 'event', 'item', 'pet', 'topic', 'other'];
/** What an edge is saved with when the strength field holds no number. */
const DEFAULT_WEIGHT = 0.8;

/**
 * The strength a link is saved with: what was typed, held to 0–1. Zero is a
 * strength a parent can ask for ("this never ripples on"), so only a field
 * with no number in it falls back to the default.
 */
function edgeWeight(typed: string): number {
  const value = typed.trim() === '' ? NaN : Number(typed);
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : DEFAULT_WEIGHT;
}

const KIND_STYLE: Record<string, string> = {
  person: 'text-sky-300 bg-sky-500/10 border-sky-500/30',
  activity: 'text-violet-300 bg-violet-500/10 border-violet-500/30',
  place: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30',
  org: 'text-amber-300 bg-amber-500/10 border-amber-500/30',
  event: 'text-rose-300 bg-rose-500/10 border-rose-500/30',
  item: 'text-teal-300 bg-teal-500/10 border-teal-500/30',
  pet: 'text-orange-300 bg-orange-500/10 border-orange-500/30',
  topic: 'text-indigo-300 bg-indigo-500/10 border-indigo-500/30',
  other: 'text-muted border-border',
};

export function GraphModule() {
  const t = useTranslations();
  const plural = usePlural();
  const { familyId, userId } = useApp();
  const { success, error: toastError } = useToast();

  // Read WHOLE, paged on the id, to the same ceilings as the server's graph
  // read (lib/reasoning/context.ts loadFamilyGraph). One request each stopped at
  // PostgREST's 1,000 rows, an arbitrary 1,000 with no order: a household the
  // twin projector had given 3,709 entities read "Entities (1000)", and its
  // hubs, links, impact and paths were worked out over a part of the graph.
  // Past the ceiling the read fails, and the panel says it could not load.
  const { data: entityRows, loading: entityLoading, error: entityError, refresh: refreshEntities, refreshAndConfirm: confirmEntities } = useRealtimeQuery<EntityRow>({
    table: 'graph_entities', familyId, deps: [familyId],
    fetcher: (sb) => readAllAsQuery<EntityRow>((from, to) => sb.from('graph_entities').select('*')
      .eq('family_id', familyId).order('id').range(from, to), { max: GRAPH_ENTITY_MAX }),
  });
  const { data: edgeRows, loading: edgeLoading, error: edgeError, refresh: refreshEdges, refreshAndConfirm: confirmEdges } = useRealtimeQuery<EdgeRow>({
    table: 'graph_edges', familyId, deps: [familyId],
    fetcher: (sb) => readAllAsQuery<EdgeRow>((from, to) => sb.from('graph_edges').select('*')
      .eq('family_id', familyId).order('id').range(from, to), { max: GRAPH_EDGE_MAX }),
  });
  const loading = entityLoading || edgeLoading;
  const error = entityError || edgeError;
  const refresh = () => { void refreshEntities(); void refreshEdges(); };

  // Nothing pushes graph rows to this screen. `graph_entities`/`graph_edges` are
  // absent from REALTIME_TABLES (lib/realtime/published-tables.ts), so
  // `useRealtimeQuery` deliberately opens no channel for them — a write from
  // this component reaches the mounted list only if the component reads it back.
  // Every write path below therefore reads back BEFORE it claims success, so a
  // green toast can never announce rows the list beside it is still not showing.
  // The pruning half is what makes a silent claim actively harmful: a twin
  // rebuild deletes nodes, and a stale list keeps offering those deleted ids to
  // AddEdgeModal, whose insert then fails on the graph_edges foreign key.
  //
  // Both tables are read back even after a write that touched only one. The
  // list below renders only while BOTH reads are healthy (`error` above is
  // `entityError || edgeError`, and a failed read swaps the whole panel for
  // ErrorState), so a row is on screen only when both confirm — and a second
  // read that heals a previously failed one is what puts it back there.
  const readBack = async () => {
    const [entities, edges] = await Promise.all([confirmEntities(), confirmEdges()]);
    return entities.ok && edges.ok;
  };

  const graph: Graph = useMemo(() => ({
    entities: (entityRows ?? []).map((e) => ({
      id: e.id, kind: e.kind as EntityKind, name: e.name, refTable: e.ref_table, refId: e.ref_id,
      attributes: (e.attributes as Record<string, unknown>) ?? {},
    })),
    edges: (edgeRows ?? []).map((e) => ({
      id: e.id, sourceId: e.source_id, targetId: e.target_id, relation: e.relation, weight: Number(e.weight),
    })),
  }), [entityRows, edgeRows]);

  const index = useMemo(() => buildIndex(graph), [graph]);
  const topHubs = useMemo(() => hubs(index, 5), [index]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = selectedId ? index.byId.get(selectedId) ?? null : null;
  const selectedNeighbours = selected ? neighbours(index, selected.id) : [];
  const selectedImpact = selected ? propagateImpact(index, selected.id).slice(0, 8) : [];

  // "How are these related?" path finder.
  const [fromId, setFromId] = useState('');
  const [toId, setToId] = useState('');
  const path = fromId && toId ? findPath(index, fromId, toId) : null;

  // Add entity / edge modals. `entityOpening`/`edgeOpening` count how many
  // times each has been opened: a write notes the count when it submits, and
  // its read-back closes the modal only while that same opening is still up.
  const [addEntity, setAddEntity] = useState(false);
  const [addEdge, setAddEdge] = useState(false);
  const entityOpening = useRef(0);
  const edgeOpening = useRef(0);
  const openEntity = () => { entityOpening.current += 1; setAddEntity(true); };
  const openEdge = () => { edgeOpening.current += 1; setAddEdge(true); };

  // Rebuild the graph from the family's real cross-domain data (the twin projector).
  const [projecting, setProjecting] = useState(false);
  async function rebuildFromData() {
    setProjecting(true);
    try {
      const res = await projectTwinAction();
      if (!res.ok) { toastError(res.error ?? 'Could not rebuild the twin'); return; }
      if (res.entities === 0) { toastError(t('graphModule.noFamilyDataToProject')); return; }
      // The projection wrote; the screen has not read it yet. Stay "Syncing…"
      // until the new nodes and links are actually in hand.
      if (!await readBack()) { toastError(t('graphModule.rebuiltButNotOnScreen')); return; }
      success(t('modules.twinSynced', { entities: res.entities ?? 0, edges: res.edges ?? 0 }));
    } finally {
      setProjecting(false);
    }
  }

  // The modal awaits these while its button stays on "Adding…"/"Linking…", the
  // same way "Rebuild from data" stays on "Syncing…": the read-back runs with
  // the pending control still on screen, and the modal closes only once the
  // answer is in — either way, so its button is never re-enabled over a row
  // that already exists.
  //
  // Cancel, the X and ESC stay live meanwhile: a read-back settles only when
  // its network round trip does (use-realtime-query.ts has no timeout of its
  // own), and a parent must not be trapped behind one that stalls. So the close
  // is owed only to the opening that did the write. A parent who cancelled out
  // of "Adding…", opened a fresh modal and started typing keeps that modal and
  // what is in it. The toast is owed regardless: the row exists whether or not
  // they waited for it, and the list beside them has just moved (or failed to).
  async function entityWasSaved(name: string) {
    const opening = entityOpening.current;
    const shown = await readBack();
    if (opening === entityOpening.current) setAddEntity(false);
    if (!shown) { toastError(t('graphModule.savedButNotOnScreen')); return; }
    success(t('modules.addedNamed', { name }));
  }

  async function edgeWasSaved() {
    const opening = edgeOpening.current;
    const shown = await readBack();
    if (opening === edgeOpening.current) setAddEdge(false);
    if (!shown) { toastError(t('graphModule.savedButNotOnScreen')); return; }
    success(t('graphModule.linked'));
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('graph.knowledgeGraph')}
        description={t('graphModule.theHouseholdModelledAsLinked')}
        action={
          <>
            <Button onClick={rebuildFromData} disabled={projecting}>
              <Sparkles className="size-4" /> {projecting ? 'Syncing…' : 'Rebuild from data'}
            </Button>
            <Button variant="secondary" onClick={openEntity}><Plus className="size-4" /> {t('graph.entity')}</Button>
            <Button variant="secondary" onClick={openEdge} disabled={graph.entities.length < 2}>
              <GitBranch className="size-4" /> {t('graph.link')}
            </Button>
          </>
        }
      />

      {loading ? (
        <SkeletonList count={4} />
      ) : error ? (
        <ErrorState message={t('graphModule.couldNotLoadTheKnowledge')} onRetry={refresh} />
      ) : graph.entities.length === 0 ? (
        <EmptyState onAdd={openEntity} onRebuild={rebuildFromData} projecting={projecting} />
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          {/* Left: entity list + hubs */}
          <div className="space-y-4 lg:col-span-1">
            <div className="rounded-xl border border-border bg-surface/40 p-4">
              <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-muted">
                <Users className="size-4" /> {t('graph.entities')}{graph.entities.length})
              </h3>
              <div className="max-h-80 space-y-1 overflow-y-auto">
                {graph.entities.map((e) => (
                  <button
                    key={e.id}
                    onClick={() => setSelectedId(e.id)}
                    className={cn(
                      'flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-sm transition',
                      selectedId === e.id ? 'border-brand bg-brand/10' : 'border-transparent hover:bg-muted/5',
                    )}
                  >
                    <span className="truncate">{e.name}</span>
                    <span className={cn('ml-2 shrink-0 rounded-full border px-2 py-0.5 text-[10px]', KIND_STYLE[e.kind] ?? KIND_STYLE.other)}>
                      {e.kind}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {topHubs.length > 0 && (
              <div className="rounded-xl border border-border bg-surface/40 p-4">
                <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-muted">
                  <Sparkles className="size-4" /> {t('graph.householdHubs')}
                </h3>
                <p className="mb-2 text-xs text-muted">{t('graph.theMostConnectedThingsWhereCoordination')}</p>
                <ul className="space-y-1.5">
                  {topHubs.map((h) => (
                    <li key={h.entity.id} className="flex items-center justify-between text-sm">
                      <button onClick={() => setSelectedId(h.entity.id)} className="truncate hover:underline">{h.entity.name}</button>
                      <span className="text-xs text-muted">{plural('graphModule.linkCount', h.degree)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Right: reasoning panels */}
          <div className="space-y-4 lg:col-span-2">
            {/* Path finder */}
            <div className="rounded-xl border border-border bg-surface/40 p-4">
              <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-muted">
                <Route className="size-4" /> {t('graph.howAreTheseRelated')}
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <Select aria-label={t('graph.relationshipFromEntity')} value={fromId} onChange={(e) => setFromId(e.target.value)} className="min-w-40 flex-1">
                  <option value="">From…</option>
                  {graph.entities.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                </Select>
                <ArrowRight className="size-4 text-muted" />
                <Select aria-label={t('graph.relationshipToEntity')} value={toId} onChange={(e) => setToId(e.target.value)} className="min-w-40 flex-1">
                  <option value="">To…</option>
                  {graph.entities.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                </Select>
              </div>
              {fromId && toId && (
                <div className="mt-3 rounded-lg border border-border bg-muted/5 p-3 text-sm">
                  {path ? (
                    <span className="font-mono text-xs leading-relaxed">{describePath(index, path)}</span>
                  ) : (
                    <span className="text-muted">{t('graph.noRelationshipPathFoundTryLinking')}</span>
                  )}
                </div>
              )}
            </div>

            {/* Selected entity: connections + impact */}
            {selected ? (
              <div className="rounded-xl border border-border bg-surface/40 p-4">
                <div className="mb-3 flex items-center gap-2">
                  <span className={cn('rounded-full border px-2 py-0.5 text-[10px]', KIND_STYLE[selected.kind] ?? KIND_STYLE.other)}>{selected.kind}</span>
                  <h3 className="text-base font-semibold">{selected.name}</h3>
                </div>

                <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{t('graph.directlyConnected')}</h4>
                {selectedNeighbours.length === 0 ? (
                  <p className="text-sm text-muted">{t('graph.notLinkedToAnythingYet')}</p>
                ) : (
                  <div className="mb-4 flex flex-wrap gap-2">
                    {selectedNeighbours.map((n, i) => (
                      <button
                        key={`${n.entity.id}-${i}`}
                        onClick={() => setSelectedId(n.entity.id)}
                        className="rounded-full border border-border px-3 py-1 text-xs hover:bg-muted/5"
                      >
                        <span className="text-muted">{n.direction === 'out' ? n.relation : `←${n.relation}`} </span>
                        {n.entity.name}
                      </button>
                    ))}
                  </div>
                )}

                <h4 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
                  <Zap className="size-3.5" /> {t('graph.ifThisChangesItRipplesTo')}
                </h4>
                {selectedImpact.length === 0 ? (
                  <p className="text-sm text-muted">{t('graph.nothingDownstreamThisIsALeaf')}</p>
                ) : (
                  <ul className="space-y-1.5">
                    {selectedImpact.map((imp) => (
                      <li key={imp.entity.id} className="flex items-center gap-2 text-sm">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted/10">
                          <div className="h-full rounded-full bg-amber-400/70" style={{ width: `${Math.round(imp.score * 100)}%` }} />
                        </div>
                        <button onClick={() => setSelectedId(imp.entity.id)} className="w-32 truncate text-right hover:underline">{imp.entity.name}</button>
                        <span className="w-10 text-right text-xs text-muted">{Math.round(imp.score * 100)}%</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted">
                {t('graph.selectAnEntityToSeeIts')}
              </div>
            )}
          </div>
        </div>
      )}

      {addEntity && (
        <AddEntityModal
          familyId={familyId} userId={userId}
          onClose={() => setAddEntity(false)}
          onSaved={entityWasSaved}
          onError={toastError}
        />
      )}
      {addEdge && (
        <AddEdgeModal
          familyId={familyId} userId={userId} entities={graph.entities}
          onClose={() => setAddEdge(false)}
          onSaved={edgeWasSaved}
          onError={toastError}
        />
      )}
    </div>
  );
}

function EmptyState({ onAdd, onRebuild, projecting }: { onAdd: () => void; onRebuild: () => void; projecting: boolean }) {
  const t = useTranslations();
  return (
    <div className="rounded-xl border border-dashed border-border p-10 text-center">
      <Network className="mx-auto mb-3 size-8 text-muted" />
      <h3 className="mb-1 text-base font-semibold">{t('graph.buildYourFamilyAposSGraph')}</h3>
      <p className="mx-auto mb-4 max-w-md text-sm text-muted">{t('graphModule.pullInThePeopleActivities')}</p>
      <div className="flex justify-center gap-2">
        <Button onClick={onRebuild} disabled={projecting}>
          <Sparkles className="size-4" /> {projecting ? 'Syncing…' : 'Build from my family data'}
        </Button>
        <Button variant="secondary" onClick={onAdd}><Plus className="size-4" /> {t('graph.addManually')}</Button>
      </div>
    </div>
  );
}

function AddEntityModal({ familyId, userId, onClose, onSaved, onError }: {
  familyId: string; userId: string | null; onClose: () => void;
  onSaved: (name: string) => Promise<void>; onError: (m: string) => void;
}) {
  const t = useTranslations();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<EntityKind>('person');
  const [saving, setSaving] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const n = name.trim();
    if (!n) { onError(t('graphModule.nameIsRequired')); return; }
    setSaving(true);
    const sb = createClient();
    const { error } = await sb.from('graph_entities').insert({ family_id: familyId, name: n, kind, created_by: userId });
    if (error) { setSaving(false); onError(describeDbError(error)); return; }
    // Written. Stay on "Adding…" while the parent reads the row back onto the
    // screen; the parent closes this modal once it has.
    await onSaved(n);
  }
  return (
    <Modal open onClose={onClose} title={t('graph.addEntity')}>
      <form onSubmit={submit} className="space-y-3">
        <Field label={t('graph.name')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder={t('graphModule.emmaSoccerGrandmaSHouse')} autoFocus />}</Field>
        <Field label={t('graph.kind')}>{(id) => (
          <Select id={id} value={kind} onChange={(e) => setKind(e.target.value as EntityKind)}>
            {KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
          </Select>
        )}</Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>{t('graph.cancel')}</Button>
          <Button type="submit" disabled={saving}>{saving ? 'Adding…' : 'Add'}</Button>
        </div>
      </form>
    </Modal>
  );
}

function AddEdgeModal({ familyId, userId, entities, onClose, onSaved, onError }: {
  familyId: string; userId: string | null; entities: GraphEntity[];
  onClose: () => void; onSaved: () => Promise<void>; onError: (m: string) => void;
}) {
  const t = useTranslations();
  const [sourceId, setSourceId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [relation, setRelation] = useState('');
  const [weight, setWeight] = useState(String(DEFAULT_WEIGHT));
  const [saving, setSaving] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!sourceId || !targetId) { onError(t('graphModule.pickBothEnds')); return; }
    if (sourceId === targetId) { onError(t('graphModule.anEntityCanTLink')); return; }
    const rel = relation.trim();
    if (!rel) { onError(t('graphModule.describeTheRelationship')); return; }
    setSaving(true);
    const sb = createClient();
    const { error } = await sb.from('graph_edges').insert({
      family_id: familyId, source_id: sourceId, target_id: targetId, relation: rel,
      weight: edgeWeight(weight), created_by: userId,
    });
    if (error) { setSaving(false); onError(describeDbError(error)); return; }
    // Written. Stay on "Linking…" while the parent reads the link back onto the
    // screen; the parent closes this modal once it has.
    await onSaved();
  }
  return (
    <Modal open onClose={onClose} title={t('graph.linkTwoEntities')}>
      <form onSubmit={submit} className="space-y-3">
        <Field label={t('graph.from')}>{(id) => (
          <Select id={id} value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
            <option value="">Choose…</option>
            {entities.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </Select>
        )}</Field>
        <Field label={t('graph.relationship')}>{(id) => <Input id={id} value={relation} onChange={(e) => setRelation(e.target.value)} placeholder={t('graph.playsAtCoachedByNeedsAffects')} />}</Field>
        <Field label="To">{(id) => (
          <Select id={id} value={targetId} onChange={(e) => setTargetId(e.target.value)}>
            <option value="">Choose…</option>
            {entities.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </Select>
        )}</Field>
        <Field label={t('graph.strength01HowStronglyA')}>{(id) => (
          <Input id={id} type="number" inputMode="decimal" min="0" max="1" step="0.1" value={weight} onChange={(e) => setWeight(e.target.value)} />
        )}</Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>{t('graph.cancel')}</Button>
          <Button type="submit" disabled={saving}>{saving ? 'Linking…' : 'Link'}</Button>
        </div>
      </form>
    </Modal>
  );
}
