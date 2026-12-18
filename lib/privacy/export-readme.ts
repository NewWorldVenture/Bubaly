// lib/privacy/export-readme.ts — the plain-language page at the top of the
// export file: what is in it, whose rows each part holds, and what is left out
// on purpose and why. A family moving to another app reads this first, so it
// is written for a person, not a parser, and in the requester's language
// (the strings are in the catalogue under `exportReadme.*`).
//
// Pure: the reader decides; this only describes what the reader did.
import { EXPORT_LEFT_OUT, EXPORT_LEFT_OUT_GROUPS } from './export-areas';

export type ExportTranslate = (key: string) => string;

/** Whose rows a section holds, as the README says it. */
export type ReadmeScope = 'family' | 'own' | 'mixed' | 'withheld';

export type ExportReadme = {
  title: string;
  about: string[];
  included: { section: string; label: string; holds: string; rows: number; truncated: boolean }[];
  leftOut: { group: string; label: string; why: string; tables: string[] }[];
};

/** The lines under the title, in order. */
export const README_ABOUT_KEYS = [
  'exportReadme.aboutWhat',
  'exportReadme.aboutWho',
  'exportReadme.aboutPrivate',
  'exportReadme.aboutTruncated',
  'exportReadme.aboutFiles',
  'exportReadme.aboutSecrets',
] as const;

const SCOPE_KEYS: Record<ReadmeScope, string> = {
  family: 'exportReadme.scopeFamily',
  own: 'exportReadme.scopeOwn',
  mixed: 'exportReadme.scopeMixed',
  withheld: 'exportReadme.scopeWithheld',
};

export const readmeAreaKey = (section: string) => `exportReadme.area.${section}`;
export const readmeLeftOutKey = (group: string) => `exportReadme.leftOut.${group}`;
export const readmeLeftOutWhyKey = (group: string) => `exportReadme.leftOutWhy.${group}`;

type SectionLike = { key: string; count: number; truncated: boolean; data: unknown };

/** Whose rows one section holds: an area says per table; a core section is what the caller sees in the app. */
export function sectionScope(section: SectionLike): ReadmeScope {
  const tables = (section.data as { tables?: Record<string, { status: string; scope: 'family' | 'own' }> } | null)?.tables;
  if (!tables) return 'family';
  const read = Object.values(tables).filter((t) => t.status !== 'withheld');
  if (!read.length) return 'withheld';
  const scopes = new Set(read.map((t) => t.scope));
  if (scopes.size > 1) return 'mixed';
  return scopes.has('own') ? 'own' : 'family';
}

export function buildExportReadme(input: {
  role: string;
  sections: readonly SectionLike[];
  withheld: readonly string[];
  t: ExportTranslate;
}): ExportReadme {
  const { t } = input;
  const included = [
    ...input.sections.map((s) => ({
      section: s.key,
      label: t(readmeAreaKey(s.key)),
      holds: t(SCOPE_KEYS[sectionScope(s)]),
      rows: s.count,
      truncated: s.truncated,
    })),
    ...input.withheld.map((key) => ({
      section: key,
      label: t(readmeAreaKey(key)),
      holds: t(SCOPE_KEYS.withheld),
      rows: 0,
      truncated: false,
    })),
  ];
  return {
    title: t('exportReadme.title'),
    about: README_ABOUT_KEYS.map((key) => t(key)),
    included,
    leftOut: EXPORT_LEFT_OUT_GROUPS.map((group) => ({
      group,
      label: t(readmeLeftOutKey(group)),
      why: t(readmeLeftOutWhyKey(group)),
      tables: [...EXPORT_LEFT_OUT[group]],
    })),
  };
}
