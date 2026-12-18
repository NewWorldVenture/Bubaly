// lib/privacy/export-area-reader.ts — reads one export area (lib/privacy/export-areas.ts)
// for the caller, under the caller's own client.
//
// The rules, in the order they are applied to each table:
//
//   1. A guest never receives a table on GUEST_WITHHELD_TABLES.
//   2. A `manager` table goes to a parent or adult only.
//   3. A `managerOrOwn` table goes whole to a parent or adult; anyone else gets
//      the rows whose owner column names them, and nothing when they have no
//      member row. `own` does that for every role.
//   4. Every row loses its secret columns (`isSecretColumn`), at any depth of a
//      JSON value too, and a signed link's query string, which is what lets
//      anyone who holds the link open the file.
//
// Row-level security applies underneath all four: `scope.db` is the caller's
// client (scopeFromUserContext), so a table this reader asks for in full still
// returns only what the module's own page would.
//
// SIZE. A table is counted first and then read in pages of AREA_PAGE_SIZE, up
// to AREA_TABLE_ROW_CAP rows; the whole export stops reading rows at
// AREA_ROW_BUDGET and says which tables it cut, so one family with years of
// location pings cannot turn the download into a memory spike. A table cut
// short says so (`truncated`, with its `total`).
//
// A table the database does not have yet (a module whose migration has not
// reached this deployment) is `notSetUp`, and one the database refuses the
// caller outright is `notReadable`: both are written into the file rather than
// failing everybody's download. Any other error fails the export, as the core
// sections do: a file that says `[]` after a dropped read is the
// reassuring-but-wrong answer lib/privacy/export.ts refuses.
import 'server-only';
import { isManager } from '@/lib/constants/roles';
import { describeDbError, isMissingRelationError } from '@/lib/supabase/errors';
import { fail, SERVICE_CODES, type ServiceResult, type ServiceScope } from '@/lib/services/types';
import {
  GUEST_WITHHELD_TABLES, isSecretColumn,
  type ExportAccess, type ExportArea, type ExportAreaTable,
} from './export-areas';

export const AREA_PAGE_SIZE = 500;
export const AREA_TABLE_ROW_CAP = 2000;
export const AREA_ROW_BUDGET = 25_000;
/** How many parent ids go into one `in (...)` filter. */
const ID_CHUNK = 100;

type Row = Record<string, unknown>;

export type AreaTableStatus = 'read' | 'withheld' | 'notSetUp' | 'notReadable';

export type AreaTableExport = {
  status: AreaTableStatus;
  /** `family`: the rows the caller can see in the app. `own`: only the caller's own rows. */
  scope: 'family' | 'own';
  /** Rows the table holds for this read, before the cap. */
  total: number;
  truncated: boolean;
  rows: Row[];
};

export type AreaExport = {
  count: number;
  truncated: boolean;
  data: { tables: Record<string, AreaTableExport> };
};

/** A row budget shared by every area of one export. */
export type RowBudget = { left: number };
export const newRowBudget = (): RowBudget => ({ left: AREA_ROW_BUDGET });

// The table names are data here, so the generated client's per-table typing
// cannot follow them; this is the slice of the query builder the reader uses.
type LooseReply = { data: unknown[] | null; error: unknown; count?: number | null };
type LooseQuery = PromiseLike<LooseReply> & {
  eq(column: string, value: unknown): LooseQuery;
  in(column: string, values: readonly unknown[]): LooseQuery;
  order(column: string, opts?: { ascending?: boolean }): LooseQuery;
  range(from: number, to: number): LooseQuery;
};
type LooseDb = { from(table: string): { select(columns: string, opts?: { count?: 'exact'; head?: boolean }): LooseQuery } };

/** What one table gives this caller: withheld, the whole family's rows, or their own. */
export function tableAccessFor(
  role: string | null | undefined,
  areaAccess: ExportAccess,
  spec: ExportAreaTable,
): 'withheld' | 'family' | 'own' {
  if (role === 'guest' && GUEST_WITHHELD_TABLES.has(spec.table)) return 'withheld';
  const access = spec.access ?? areaAccess;
  const manager = isManager(role);
  switch (access) {
    case 'family': return 'family';
    case 'manager': return manager ? 'family' : 'withheld';
    case 'managerOrOwn': return manager ? 'family' : 'own';
    case 'own': return 'own';
  }
}

const SIGNED_LINK_PARAM = /^(token|sig|signature|x-amz-signature|x-amz-credential|x-goog-signature|key|access_token|auth|code|se|sp|sv)$/i;

/** A link with a signing or access parameter in its query loses the query; any other string is kept. */
function scrubString(value: string): string {
  if (!/^https?:\/\//i.test(value) || !value.includes('?')) return value;
  try {
    const url = new URL(value);
    if (![...url.searchParams.keys()].some((k) => SIGNED_LINK_PARAM.test(k))) return value;
    url.search = '';
    return url.toString();
  } catch {
    return value;
  }
}

/** Drop secret-named keys at every depth, and the query of a signed link. */
export function scrubSecrets(value: unknown): unknown {
  if (typeof value === 'string') return scrubString(value);
  if (Array.isArray(value)) return value.map(scrubSecrets);
  if (value && typeof value === 'object') {
    const out: Row = {};
    for (const [key, inner] of Object.entries(value as Row)) {
      if (isSecretColumn(key)) continue;
      out[key] = scrubSecrets(inner);
    }
    return out;
  }
  return value;
}

/** One row as it goes into the file. */
export function exportRow(spec: ExportAreaTable, row: Row): Row {
  const out = scrubSecrets(row) as Row;
  for (const column of spec.drop ?? []) delete out[column];
  if (spec.redactWhen && row[spec.redactWhen.when] === true) {
    for (const column of spec.redactWhen.columns) if (column in out) out[column] = null;
  }
  return out;
}

type Filter = (q: LooseQuery) => LooseQuery;

async function countRows(db: LooseDb, table: string, column: string, filter: Filter): Promise<{ ok: true; count: number } | { ok: false; error: unknown }> {
  const { count, error } = await filter(db.from(table).select(column, { count: 'exact', head: true }));
  if (error || typeof count !== 'number') return { ok: false, error };
  return { ok: true, count };
}

async function readPages(db: LooseDb, table: string, order: string, filter: Filter, want: number): Promise<{ ok: true; rows: Row[] } | { ok: false; error: unknown }> {
  const rows: Row[] = [];
  while (rows.length < want) {
    const from = rows.length;
    const to = Math.min(want, from + AREA_PAGE_SIZE) - 1;
    const { data, error } = await filter(db.from(table).select('*')).order(order, { ascending: true }).range(from, to);
    if (error) return { ok: false, error };
    const page = (data ?? []) as Row[];
    rows.push(...page);
    if (page.length < to - from + 1) break;
  }
  return { ok: true, rows };
}

function isPermissionError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { code?: unknown }).code === '42501');
}

/** The filters that make a read "the caller's own", or null when the caller owns nothing here. */
function ownFilters(scope: ServiceScope, spec: ExportAreaTable, parents: Map<string, AreaTableExport>): Filter[] | null {
  if (spec.owner) {
    const who = spec.owner.by === 'member' ? scope.memberId : scope.userId;
    if (!who) return null;
    const column = spec.owner.column;
    return [(q) => q.eq(column, who)];
  }
  if (spec.via) {
    const parent = parents.get(spec.via.parent);
    const ids = (parent?.status === 'read' ? parent.rows : []).map((r) => r.id).filter((id): id is string => typeof id === 'string');
    if (!ids.length) return null;
    const column = spec.via.column;
    const chunks: Filter[] = [];
    for (let i = 0; i < ids.length; i += ID_CHUNK) {
      const slice = ids.slice(i, i + ID_CHUNK);
      chunks.push((q) => q.in(column, slice));
    }
    return chunks;
  }
  // A table on an own-only rule with neither an owner nor a parent: refuse to
  // guess. tests/a-family-can-take-everything-with-them.test.ts keeps the
  // catalogue from having one.
  return null;
}

async function readTable(
  scope: ServiceScope,
  area: ExportArea,
  spec: ExportAreaTable,
  parents: Map<string, AreaTableExport>,
  budget: RowBudget,
): Promise<ServiceResult<AreaTableExport>> {
  const access = tableAccessFor(scope.role, area.access, spec);
  if (access === 'withheld') return { ok: true, data: { status: 'withheld', scope: 'family', total: 0, truncated: false, rows: [] } };

  const db = scope.db as unknown as LooseDb;
  const familyId = scope.familyId;
  const where = spec.where;
  const base: Filter = (q) => {
    let next = q.eq('family_id', familyId);
    if (where) next = next.eq(where.column, where.value);
    return next;
  };
  const parts: Filter[] | null = access === 'family' ? [base] : ownFilters(scope, spec, parents)?.map((f) => (q: LooseQuery) => f(base(q))) ?? null;
  if (!parts) return { ok: true, data: { status: 'read', scope: 'own', total: 0, truncated: false, rows: [] } };

  const order = spec.order ?? 'id';
  let total = 0;
  const rows: Row[] = [];
  for (const filter of parts) {
    const counted = await countRows(db, spec.table, order, filter);
    if (!counted.ok) return settle(scope, spec, access, counted.error);
    total += counted.count;
    const want = Math.min(counted.count, AREA_TABLE_ROW_CAP - rows.length, Math.max(0, budget.left));
    if (want <= 0) continue;
    const read = await readPages(db, spec.table, order, filter, want);
    if (!read.ok) return settle(scope, spec, access, read.error);
    budget.left -= read.rows.length;
    rows.push(...read.rows.map((row) => exportRow(spec, row)));
  }
  return { ok: true, data: { status: 'read', scope: access, total, truncated: rows.length < total, rows } };
}

/** A table the deployment lacks, or refuses this caller, is written down; anything else fails the export. */
function settle(scope: ServiceScope, spec: ExportAreaTable, access: 'family' | 'own', error: unknown): ServiceResult<AreaTableExport> {
  if (isMissingRelationError(error)) return { ok: true, data: { status: 'notSetUp', scope: access, total: 0, truncated: false, rows: [] } };
  if (isPermissionError(error)) return { ok: true, data: { status: 'notReadable', scope: access, total: 0, truncated: false, rows: [] } };
  console.error(`[privacy] export ${spec.table} read failed`, { familyId: scope.familyId, error });
  return fail(describeDbError(error, 'Could not read this part of the family’s data.'), { code: SERVICE_CODES.db });
}

/** Read every table of one area, in catalogue order (a `via` table after its parent). */
export async function readArea(scope: ServiceScope, area: ExportArea, budget: RowBudget): Promise<ServiceResult<AreaExport>> {
  const tables = new Map<string, AreaTableExport>();
  for (const spec of area.tables) {
    const read = await readTable(scope, area, spec, tables, budget);
    if (!read.ok) return read;
    tables.set(spec.table, read.data);
  }
  const all = [...tables.values()];
  return {
    ok: true,
    data: {
      count: all.reduce((n, t) => n + t.rows.length, 0),
      truncated: all.some((t) => t.truncated),
      data: { tables: Object.fromEntries(tables) },
    },
  };
}
