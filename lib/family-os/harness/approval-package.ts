// What a parent sees before saying yes, and the guard that keeps an old
// green check from approving a newer draft.
//
// From the harness guide Daniel shared (December 18): the person approving
// should decide on the finished work, not rebuild every step. The package
// names the exact version being approved, the versions of everything it was
// built from, which checks ran on that exact version, and what is still
// uncertain. If any input changes afterwards, the package is stale and the
// work goes back through its checks; only the parts that depended on the
// changed input are redone.

export type VersionMap = Record<string, number>;

export type CheckRecord = { name: string; passed: boolean; artifactVersion: number; at: string; note?: string };

export type ApprovalPackage = {
  workflowId: string;
  familyId: string;
  title: string;
  /** One or two plain sentences: what the person is saying yes to. */
  summary: string;
  artifactId: string;
  artifactVersion: number;
  /** Versions of the inputs the artifact was built from (each member's busy time, the request, ...). */
  inputVersions: VersionMap;
  checks: CheckRecord[];
  /** What Bubaly could not confirm, stated rather than hidden. */
  caveats: string[];
};

export type PackageState =
  | { status: 'ready' }
  | { status: 'stale'; reasons: string[] }
  | { status: 'not_checked'; reasons: string[] };

/**
 * Is this package still the thing it claims to be? Ready only when the
 * artifact has not moved, no input has moved, and every required check passed
 * on this exact artifact version.
 */
export function packageState(
  pkg: ApprovalPackage,
  current: { artifactVersion: number; inputVersions: VersionMap },
  requiredChecks: readonly string[],
): PackageState {
  const stale: string[] = [];
  if (current.artifactVersion !== pkg.artifactVersion) {
    stale.push(`The plan changed (version ${pkg.artifactVersion} to ${current.artifactVersion}).`);
  }
  const names = new Set([...Object.keys(pkg.inputVersions), ...Object.keys(current.inputVersions)]);
  for (const name of [...names].sort()) {
    if (pkg.inputVersions[name] !== current.inputVersions[name]) stale.push(`${name} changed since the plan was made.`);
  }
  if (stale.length) return { status: 'stale', reasons: stale };

  const missing = requiredChecks.filter((name) =>
    !pkg.checks.some((c) => c.name === name && c.passed && c.artifactVersion === pkg.artifactVersion));
  if (missing.length) return { status: 'not_checked', reasons: missing.map((name) => `${name} has not passed on this version.`) };
  return { status: 'ready' };
}

export type DependencyGraph = Record<string, readonly string[]>;

/**
 * Everything downstream of the changed nodes, so only that part is redone.
 * `graph` maps each node to the nodes it depends on. Cycles are tolerated.
 */
export function invalidatedBy(graph: DependencyGraph, changed: readonly string[]): string[] {
  const dependents = new Map<string, string[]>();
  for (const [node, deps] of Object.entries(graph)) {
    for (const dep of deps) dependents.set(dep, [...(dependents.get(dep) ?? []), node]);
  }
  const seen = new Set<string>();
  const queue = [...changed];
  while (queue.length) {
    const next = queue.shift() as string;
    for (const node of dependents.get(next) ?? []) {
      if (!seen.has(node)) {
        seen.add(node);
        queue.push(node);
      }
    }
  }
  for (const node of changed) seen.delete(node);
  return [...seen].sort();
}
