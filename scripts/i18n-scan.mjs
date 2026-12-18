// scripts/i18n-scan.mjs — find user-facing English still hardcoded in the UI.
//
// Two jobs, one scanner:
//   1. During the migration, `--list <glob>` prints the real strings in a file
//      or surface so they can be lifted into the catalogue accurately, rather
//      than retyped from memory and subtly changed.
//   2. Afterwards, `--surface <name>` gates a surface in CI: once a surface is
//      declared translated it must stay translated, so a new hardcoded string
//      fails the build instead of silently shipping English to every locale.
//
// Deliberately conservative. It reports only strings that look like prose a
// person reads — two or more words, or one capitalised word of four-plus
// letters — and skips the many string-shaped things in a React codebase that
// are not copy: class names, keys, ids, URLs, icon names, enum values. A
// scanner that cries wolf gets muted, which is worse than one that misses a
// little.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const ROOT = process.cwd();

/** Surfaces that are expected to be fully translated. CI fails on new findings
 *  here. Add a surface only once it is actually clean — a false green is worse
 *  than an honest gap. */
export const GATED_SURFACES = {
  // The language control itself.
  'i18n-ui': ['components/i18n'],
  // The authenticated app chrome — top bar, account menu, sidebar, mobile nav,
  // the quick-capture sheet and the ⌘K bar. Every signed-in page renders this,
  // so a regression here is visible on all of them at once.
  //
  // This is the DIRECTORY and not app-shell.tsx alone, and the difference was a
  // real escape. `scanPaths` walks the filesystem, not the import graph, so
  // naming the one file gated the one file: app-shell.tsx was clean while the
  // two components it renders on line 398-399 shipped ten English strings —
  // "Task / Note / Event / Shopping", "e.g. Pack lunches", "Undo" — to every
  // non-English family on all 354 signed-in pages, and the gate reported the
  // surface clean. A comment promising "the app chrome" has to be gated as the
  // app chrome; a file list can only ever be as current as the last person who
  // remembered to extend it.
  'app-shell': ['components/app'],
  // The public marketing header, on every unauthenticated page.
  'marketing-header': ['components/marketing/site-header.tsx'],
  // The public marketing site: every page under (marketing) and every component
  // it renders. This is the whole signed-out experience — home, pricing,
  // features, the four legal documents, the FAQ, the blog chrome and the footer.
  'marketing-pages': ['app/(marketing)'],
  'marketing-components': ['components/marketing'],
  // The blog's own components (/blog and every post). Outside both surfaces
  // above, so the heart button's four labels and the subscribe form's
  // fallback error stayed English on a translated blog. Audit C1-S9-103.
  'marketing-blog-components': ['components/blog'],
  // The two pure catalogs the public family-display page renders. Copy parked
  // in a data structure under lib/ is the blind spot this gate exists for.
  'marketing-display-catalogs': ['lib/marketing/certified-devices.ts', 'lib/marketing/display-compare.ts'],
  // The generated marketing pages — /questions, /guides, /compare, /alternatives,
  // /audiences, /resources, /glossary, /p. They live under lib/ because they are
  // one renderer over a database table, so neither marketing surface above
  // reached them, and they shipped their CTA, their FAQ heading and their
  // breadcrumb chip in English on every locale.
  'marketing-public-pages': ['lib/marketing/public-pages.tsx'],
  // Pure helpers under lib/ whose strings the PUBLIC site renders: the consent
  // banner every visitor meets first, the /lp call to action, the progressive
  // profile nudge, the trust-center status pills and the footer's social row.
  // They are imported at build time, long before a request has a locale, so
  // each one holds catalogue KEYS and its component resolves them.
  // Guardian's safety vocabulary: the trust tiers, the six call-routing modes
  // and their descriptions, and the fourteen scam types. Five client components
  // render these maps, and a Dutch or Spanish family used to get a fully
  // translated page with the REASON THEIR CALL WAS BLOCKED in English. Only
  // these three files are listed, not `lib/guardian`: the module's other copy is
  // written by Twilio webhooks and by a cron into rows a family reads later, and
  // neither has a reader's locale — that is blocked on I18N-001, and gating a
  // dirty surface teaches everyone to ignore the gate.
  'guardian-copy': [
    'lib/guardian/trust.ts',
    'lib/guardian/pipeline.ts',
    'lib/guardian/scam.ts',
  ],
  'marketing-lib-copy': [
    'lib/marketing/consent-ui.ts',
    'lib/marketing/landing.ts',
    'lib/marketing/progressive-profile.ts',
    'lib/marketing/trust-ledger.ts',
    'lib/marketing/social-links.ts',
  ],
  // The super-admin services and growth screen: usage meters, upgrade
  // buttons and the early-warning banner shown on every admin page.
  'admin-service-growth': ['app/(app)/admin/growth', 'components/admin/service-growth'],
  // Recipes: import a recipe from a pasted link (preview, paste fallback, save).
  'recipe-link-import': ['components/modules/recipe-link-import.tsx', 'app/(app)/dashboard/recipes/link-actions.ts'],
};

// NOT gated: `everything` — ['app', 'components'].
//
// It used to be, on the strength of a zero from a scanner that could not see
// copy in a data structure, could not see a JSX prop outside a fixed allowlist,
// and skipped every directory named `mobile`. Widening it turned that zero into
// 2,343 real strings, so the promise the gate was making had never been true;
// it just had no way to notice. It goes back in the list when it scans clean and
// not before, because a surface that is gated while dirty teaches everyone to
// ignore the gate.

// Build output and VCS metadata nest anywhere, so these are skipped at any
// depth.
const IGNORE_ANYWHERE = new Set([
  'node_modules', '.next', '.git', 'out', 'dist', 'coverage',
  'test-results', 'playwright-report',
]);

// Sibling PROJECTS at the repo root: the Expo app and the native shells, which
// have their own copy and their own translation story.
//
// Matched by path from the root, NOT by name. Matching the bare name skipped
// every directory called `mobile` at any depth — including
// `app/(marketing)/mobile`, the public Mobile App page, whose eight hardcoded
// English strings were therefore invisible to the gate. The surface said clean
// while a visitor could read English on the page, which is the exact failure
// this scanner exists to prevent.
const IGNORE_AT_ROOT = new Set(['ios', 'android', 'mobile']);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (IGNORE_ANYWHERE.has(entry)) continue;
    const full = join(dir, entry);
    if (IGNORE_AT_ROOT.has(entry) && relative(ROOT, full) === entry) continue;
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

// Strings that are structurally not copy, however word-like they look.
const NOT_COPY = [
  // TypeScript between two generics, which the JSX-text rule reads as a text
  // node: `type Member = Tables<'family_members'>; type Plan = Tables<'plans'>`
  // yields "; type Plan = Tables". 126 of 2,800 findings were this, so the count
  // overstated the English on screen by about 4.5%.
  /^[;,]?\s*(export\s+)?(type|interface)\s+\w+\s*(=|extends)/,
  /^https?:\/\//i,
  /^\//,                        // paths
  /^[a-z0-9-]+$/,               // slugs, ids, css tokens
  /^[A-Z0-9_]+$/,               // SCREAMING enums
  // A string that OPENS on a digit is usually a measurement, a time or an id —
  // `8:00 AM`, `1024px`, `5 min` — and the flat rule `/^\d/` excluded all of
  // them. It excluded copy too: the numbered step `2. AI understands it`, its
  // neighbour `3. It's organized for your family` and the assistant's reply
  // `2 chores due, and 1 appointment.` all sat on the gated marketing surface
  // in English with the gate reporting the file clean. What separates them is
  // what FOLLOWS the number — a lowercase word of four or more letters is
  // prose; `AM`, `PM`, `px` and `min` are units.
  /^\d(?![\s\S]*[a-z]{4})/,
  /^[^a-zA-Z]*$/,               // no letters at all
  /^&[a-z]+;$/i,                // bare entities
  // Source code that happens to sit between a `>` and a `<`. Widening the text
  // pattern to span newlines pulled in fragments like `); return locked ? (`.
  //
  // Braces stay excluded — a `{` in a string is a template or an object, never
  // prose. The SEMICOLON does not: it is ordinary punctuation, and excluding it
  // hid a whole English paragraph on /faq ("Parents manage everything; adults
  // manage shared household data; teens manage their own items…") from a gate
  // that reported the file clean. The fragment the comment cites is caught by
  // the two rules below it — `=>` and the statement keywords — which is what
  // was really doing the work here.
  /[{}]/,
  /=>/,
  /\b(?:return|const|let|var|function|import|export|typeof|null|undefined)\b/,
  // Bracket punctuation at either end means we sliced through an expression,
  // not a sentence: `) : isActive ? (` sits between a `>` and a `<` exactly the
  // way copy does. Prose in this product never starts or ends on a bracket.

  // The leaks that survived all of the above, each one seen in this repo. They
  // are grouped by the signal rather than by the file, because the file changes
  // and the signal does not: prose in this product never contains a logical
  // operator, a strict comparison, a snake_case identifier, a line comment or a
  // method call, and never OPENS on `:`, `=` or `,` — those are all fragments of
  // an expression that happened to sit between a `>` and a `<`.
  // A TYPE ANNOTATION. `void; pinned: Set` is the destructured-parameter
  // annotation in free-tier-sidebar.tsx, and it surfaced the moment the
  // app-shell surface was widened from one file to the directory — a true
  // positive for the widening and a false positive for the scanner. The signal
  // is an identifier followed by `:` and a TYPE, which prose does not do.
  // Measured the way every rule in this block was: replayed against all 13,480
  // English strings already in the catalogue, which are copy by construction.
  // It excludes ZERO of them, so it costs nothing and the price is not implied.
  /\b\w+:\s*(?:Set|Map|Record|Promise|Array|ReadonlyArray|string|number|boolean|void|unknown|never)\b/,
  /&&|\|\|/,                    // `todayStr && i.due_date`
  /===|!==/,                    // `( items.length === 0 ?`
  // snake_case. Every rule in this block was measured the only way that proves
  // anything: replayed against all 7,449 English strings already in the
  // catalogue, which are copy by construction. Between them they exclude
  // exactly TWO pieces of real copy — the hint
  // "plays, at, coached_by, needs, affects…", which lists relationship kinds by
  // their column names, and the admin label "UTM source(s), comma-sep", whose
  // "(s)," reads as a closing paren followed by an argument. Both are already
  // translated, so the cost is that the scanner would not notice them
  // regressing. That is the whole price; it is written down rather than implied.
  /[a-z][A-Za-z0-9]*_[a-z]/,    // `ai_handle_first`
  // A line comment ANYWHERE in the match, not just at its start: the `>` the
  // scanner sliced from is often several tokens earlier, so the fragment reads
  // `( // eslint-disable-next-line @next/next/no-img-element`.
  /\/\//,
  /\b[A-Za-z_$][\w$]*:\s*(?:string|number|boolean|unknown|any|void|never|Promise)/,
  /^\s*,\s*[A-Za-z_$][\w$]*:\s*$/,  // `, blocked:` — an object literal, sliced
  /\.[A-Za-z_$][\w$]*\(/,       // `sb.from('marketplace_offers')`
  // Bare TYPE names, by name. `Promise` reads as one capitalised word of
  // four-plus letters, which is exactly the shape of a real one-word label, so
  // nothing structural can tell them apart. The list is deliberately the two
  // that have actually leaked and not every global: `Record` and `Number` are
  // both real copy in this product ("Record payment", a form field called
  // "Number"), and excluding them cost more than they were worth.
  /^Promise(?:Like)?$/,
  // A list of CSS lengths — "-80px 0px -60% 0px". Every token is a signed
  // number with a unit, which no sentence in this product is.
  /^-?[\d.]+(?:px|rem|em|vh|vw|%|s|ms|deg|fr)?(?:\s+-?[\d.]+(?:px|rem|em|vh|vw|%|s|ms|deg|fr)?)+$/,
  // A TypeScript assertion, by the type it asserts. Bare `as X` is not usable —
  // "Download statement as CSV" and "Print / Save as PDF" are both real copy —
  // so this lists the types that only ever appear in code.
  /\bas\s+(?:Record|Array|Partial|Readonly|Promise|unknown|any|const)\b/,
  // A tone map keys its Tailwind classes by name, and `error:` is one of those
  // names: `error: 'text-rose-300 bg-rose-500/10 border-rose-500/30'` is a
  // class list, not a sentence. Two or more Tailwind-shaped tokens say so.
  /(?:^|\s)(?:text|bg|border|ring|from|to|via|hover|focus)[-:][\w[\]/.-]+(?:\s|$).*(?:^|\s)(?:text|bg|border|ring|from|to|via|hover|focus)[-:]/,
  // A class list in general, not only the tone maps: EVERY token is
  // utility-shaped (a hyphen, a slash, or a variant colon, and no capitals or
  // sentence punctuation). Written as "all tokens" rather than "contains a
  // utility" so a real sentence with a hyphenated word — "Offline-friendly",
  // "Real-time sync" — is untouched. Needed once copy is recognised by the
  // VALUE rather than by an allowlist of property names, because `tint`,
  // `iconBg`, `ring` and `cls` all hold class strings.
  /^(?:[a-z0-9]+[-:/][\w[\]()/.,%#-]*)(?:\s+[a-z0-9[]+[-:/][\w[\]()/.,%#-]*)+$/,
  /^\s*:\s.*\?\s*$/,           // `: error ?` — the middle of a ternary
  /\s\?\s*$/,                   // `on ?` — the head of one. English copy does
                                //   not put a space before its question mark;
                                //   French does, but only translations do, and
                                //   this scanner reads English source.
  /^\s*=\s/,                    // `= TIER_RANK[it.tier] ?`
  /\?\?/,                       // `(assignments ?? []).map`
  /`/,                          // a template literal is code, not a sentence
  /\[\]|\)\s*:/,               // `, fields: FieldDef[]): Record`
  /\b[a-z][\w$]{2,}\([\w$]{2,}/,  // `generate(tab as Exclude` — a call, not a phrase
  /\)\s*[,)\]]/,                // `isProviderConfigured(p)]), )`
];

// Props whose value is COPY. This list is the scanner's biggest blind spot when
// it is short: `<ErrorState message="Could not load support tickets." />` sat in
// two admin pages through the whole migration because `message` was not on it,
// and the count said zero while a person could read English on the screen. If a
// component takes a string a person reads, its prop name belongs here.
//
// Recognised the same way as data literals below: by the VALUE, with the
// properties that are never copy named in NOT_COPY_PROPS. An allowlist was
// tried first and each gap had to be found by reading English off a shipped
// page — `message`, then `eyebrow`, then `priceSub`.
const NOT_COPY_PROPS = new Set([
  'className', 'href', 'id', 'key', 'icon', 'type', 'slug', 'path', 'url', 'color',
  'tone', 'variant', 'table', 'column', 'event', 'role', 'status', 'kind', 'provider',
  'locale', 'tz', 'src', 'format', 'pattern', 'value', 'field', 'op', 'method', 'mode',
  'align', 'size', 'position', 'target', 'rel', 'as', 'bucket', 'scope', 'from', 'to',
  'env', 'model', 'sort', 'order', 'dir', 'ext', 'mime', 'tag', 'group', 'domain',
  'host', 'port', 'prefix', 'suffix', 'sep', 'delimiter',
  // Inline-style properties. A React `style={{ … }}` holds CSS, and a CSS value
  // reads as copy once a leading digit stops disqualifying it: `620% auto` is a
  // background size, not a sentence, and `auto` is the four lowercase letters
  // that make it look like one.
  'backgroundSize', 'backgroundPosition', 'backgroundImage', 'background',
  'width', 'height', 'minWidth', 'minHeight', 'maxWidth', 'maxHeight',
  'top', 'left', 'right', 'bottom', 'inset', 'gap', 'flex', 'aspectRatio',
  'padding', 'margin', 'fontSize', 'lineHeight', 'borderRadius', 'boxShadow',
  'transformOrigin', 'objectPosition', 'gridTemplateColumns', 'gridTemplateRows',
  // SVG and image geometry. `d` holds a path — "M18.244 2.25h3.308l…" reads as
  // two words of prose to any rule that does not know the attribute — and
  // `sizes` holds a media-query list, "(min-width: 1024px) 800px, 100vw".
  'd', 'sizes', 'viewBox', 'points', 'transform', 'fill', 'stroke', 'preserveAspectRatio',
  // Geometry and machine-readable enums. `rootMargin: '-80px 0px -60% 0px'` is
  // an IntersectionObserver margin, and schema.org's `operatingSystem` is a
  // value a crawler parses, not a sentence a person reads. Both were lifted.
  'rootMargin', 'threshold', 'operatingSystem', 'priceCurrency', 'currency',
  '@type', '@context', 'applicationCategory', 'datePublished', 'dateModified',
  // Class-string holders. The value rule above catches most, but these carry a
  // single utility often enough to be worth naming.
  'tint', 'bg', 'ring', 'iconBg', 'cls', 'chip', 'badgeClass', 'wrap', 'hover', 'active',
  // An AI system prompt is instructions to a model, not text a person reads.
  'prompt', 'system', 'instruction', 'instructions',
  // Plan/tier identifiers. They index badge and rank maps and are typed as
  // string-literal unions, so a key here does not compile; the visible label
  // is a separate lookup (see HI_TIER_LABEL in pricing-content.tsx).
  'tier', 'plan', 'level',
]);

const PROP_PATTERN = /\b([A-Za-z_$][\w$-]*)="([^"{}]{3,})"/g;

/**
 * Copy sitting in a DATA structure rather than in the markup:
 *
 *   const GROUPS = [{ title: 'Product', links: [{ label: 'Features' }] }];
 *
 * The scanner saw none of this. `{l.label}` renders it, so it is copy by every
 * measure that matters, but it is neither a JSX text node nor a JSX attribute —
 * and a nav, a footer, a settings list or a feature grid is almost always
 * written this way. The whole site footer shipped untranslated behind this gap,
 * on every marketing page, while the surface reported clean.
 *
 * Recognised by the VALUE, with a list of properties that are never copy. An
 * allowlist of property names was tried first and lost: `eyebrow`, `desc`,
 * `when`, `what` and `meta` each had to be discovered by finding untranslated
 * text on a shipped page, which is the failure this scanner exists to prevent.
 * A denylist is wrong in the other direction — it over-reports — and that is
 * the direction to be wrong in.
 */

const DATA_PATTERN = /(?:^|[\s,{[])([A-Za-z_$][\w$]*)\s*:\s*'([^'\\\n]{3,})'/gm;

/**
 * Copy in an ARRAY under a copy-carrying property:
 *
 *   { heading: 'Managing cookies', body: ['You can control cookies through…'] }
 *
 * The legal pages — cookies, privacy, terms, acceptable use — are written this
 * way, so their entire policy text was invisible: the scanner saw the headings
 * (a `prop: 'value'`) and none of the paragraphs under them. Nested arrays are
 * included, since a `body` mixes paragraphs with bullet lists.
 *
 * The span is bounded by the matching bracket rather than a lazy `[^\]]*`, so a
 * body containing an apostrophe or a nested list still reads to its real end.
 */
const ARRAY_PROP_PATTERN = /\b([A-Za-z_$][\w$]*)\s*:\s*\[/g;
/**
 * The same copy, bound to a NAME instead of a property:
 *
 *   const workflows = [
 *     ['Morning ready', 'Schedules, reminders, and handoffs in one calm view.'],
 *   ];
 *
 * This is the fourth blind spot, and it hid a card strip rendered on
 * /how-it-works in English under a translated heading — on the gated
 * marketing surface, with the gate reporting clean. `prop: [` and `const x = [`
 * are the same mistake to a reader; only the binding differs, and the scanner
 * was matching the binding rather than the copy.
 *
 * The name is captured so NOT_COPY_PROPS still exempts the identifier lists
 * (route tables, class-name maps) that legitimately hold short lowercase
 * tokens.
 */
const ARRAY_VAR_PATTERN = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::\s*[^=;]+?)?=\s*\[/g;
/**
 * The same copy again, bound to NOTHING — an array literal written straight
 * into the markup and mapped on the spot:
 *
 *   {['Pack soccer gear', 'Bring snacks', 'Team jersey'].map(item => …)}
 *
 * Neither pattern above sees it: there is no property and no `const`. It is
 * matched by the shape that gives it away, an open bracket whose first element
 * is a string. Usually it has no name to look up and the VALUE rules do all the
 * work, which is what they are for; the one name worth capturing is the JSX
 * attribute it is sometimes the value of — `className={['group flex …'].join(' ')}`
 * is a class list, and `className` is already in NOT_COPY_PROPS. The three
 * patterns overlap on `prop: ['…']` and `const x = ['…']`, so findings are
 * deduplicated by offset below.
 */
const ARRAY_INLINE_PATTERN = /(?:\b([A-Za-z_$][\w$]*)\s*=\s*\{\s*)?\[\s*'/g;
const STRING_IN_ARRAY = /'((?:[^'\\\n]|\\.){3,})'/g;
/**
 * `…, tier: '` — the string is the VALUE OF A PROPERTY, so DATA_PATTERN owns it
 * and NOT_COPY_PROPS decides whether it is copy. Reporting it here as well
 * would report it twice AND lose the property name that makes the decision:
 * `const SWITCH_HIGHLIGHTS: Highlight[] = [{ …, tier: 'Family Basic' }]` is a
 * plan IDENTIFIER typed as a string-literal union — a catalogue key there does
 * not compile, and its visible label is a separate HI_TIER_LABEL lookup. A
 * ternary's `: 'b'` is not matched: the character before that colon is a quote,
 * not the end of an identifier.
 */
const ARRAY_STRING_IS_PROP_VALUE = /[A-Za-z_$][\w$]*\s*:\s*$/;

function arrayFindings(source) {
  const out = [];
  const seen = new Set();
  const matches = [
    ...source.matchAll(ARRAY_PROP_PATTERN),
    ...source.matchAll(ARRAY_VAR_PATTERN),
    ...source.matchAll(ARRAY_INLINE_PATTERN),
  ];
  for (const m of matches) {
    if (NOT_COPY_PROPS.has(m[1])) continue;
    // The bracket, wherever it sits in the match: last for `prop: [` and
    // `const x = [`, one before the quote for the inline `['…'`.
    const open = (m.index ?? 0) + m[0].lastIndexOf('[');
    let depth = 0;
    let end = open;
    for (let i = open; i < source.length; i += 1) {
      const c = source[i];
      if (c === '[') depth += 1;
      else if (c === ']') { depth -= 1; if (depth === 0) { end = i; break; } }
    }
    const span = source.slice(open, end);
    for (const s of span.matchAll(STRING_IN_ARRAY)) {
      const at = open + (s.index ?? 0);
      if (seen.has(at)) continue;
      seen.add(at);
      if (ARRAY_STRING_IS_PROP_VALUE.test(span.slice(0, s.index ?? 0))) continue;
      out.push([s[1], at]);
    }
  }
  return out;
}
// Copy passed as a CALL ARGUMENT, which the two patterns above cannot see: the
// string is in expression position, not in a tag or an attribute. This is the
// third and last blind spot the migration found, and the loudest of its kind —
// `toastError('Failed to save appointment')` is a sentence a person reads, and
// the scanner reported the file clean 335 times over.
//
// Only functions whose argument is UNCONDITIONALLY user-facing are listed. A
// generic `t(`, `push(` or `set(` would drag in identifiers, table names and
// sort keys, and a scanner that cries wolf gets its findings ignored.
/**
 * A server action's failure message. These reach the user unchanged — the
 * client does `toastError(res.error)` at 149 sites — so an English literal here
 * is English on the screen no matter what language the family chose.
 *
 * They translate on the SERVER, inside the action, where `getTranslations()` is
 * available: that keeps the wire format a finished sentence and leaves all 149
 * call sites alone. `describeActionError(err, '…')`'s second argument is the
 * fallback text shown when the database error has no friendlier form, so it is
 * the same kind of string and matched too.
 */
const ACTION_ERROR_PATTERN =
  /(?:\berror:\s*|describeActionError\([^,()]+,\s*)'([^'\\\n]{4,})'/g;

/**
 * The same failure message written as a template literal (I18N-002).
 *
 * `NOT_COPY` refuses anything containing a backtick — "a template literal is
 * code, not a sentence" — and for a template sliced out of the middle of an
 * expression that is right. A template that IS the error message is not code:
 * `error: \`Too many tries. Try again in ${…}.\`` was the lockout a child saw,
 * in English in every language, and the scanner's count did not move when it was
 * removed (I18N-001). Each `${…}` is shown as `…`: a placeholder, not copy, and
 * never text the lift can find and replace — it matches quoted strings only.
 */
const TEMPLATE_BODY = String.raw`\x60((?:[^\x60\\\n$]|\\.|\$(?!\{)|\$\{[^}\n]*\})+)\x60`;
const TEMPLATE_ACTION_ERROR_PATTERN =
  new RegExp(String.raw`(?:\berror:\s*|describeActionError\([^,()]+,\s*)` + TEMPLATE_BODY, 'g');

/**
 * Template literals in two more places that are unambiguously copy (I18N-003).
 *
 * An attribute that carries words — `aria-label={`Approve: ${title}`}` is what
 * a screen reader says, `title={`${name} — upgrade to unlock`}` is a tooltip —
 * and a template standing alone as a JSX child, `{`${n} items left`}`. The
 * backtick rule in NOT_COPY hid all of them, the same blind spot I18N-002 closed
 * for toasts and action errors. Excluded on purpose: `${` nesting and any other
 * `attr={`…`}` (a className, a key or an href is not copy), and templates
 * assigned to variables, which are as often a class list or a URL as a sentence.
 */
const TEMPLATE_COPY_ATTR_PATTERN = new RegExp(
  String.raw`\b(aria-label|title|placeholder|alt|label|description)=\{\s*` + TEMPLATE_BODY + String.raw`\s*\}`, 'g');
const TEMPLATE_JSX_CHILD_PATTERN = new RegExp(String.raw`(?<![$=]\s*)\{\s*` + TEMPLATE_BODY + String.raw`\s*\}`, 'g');

/**
 * The same copy attributes written as a ternary of two quoted strings (I18N-012):
 * `title={item ? 'Edit item' : 'Add pantry item'}`. PROP_PATTERN reads only
 * `title="…"`, so every create/edit dialog title in the modules — some sixty of
 * them — shipped in English to every locale while this ratchet counted the
 * surface and did not see one. Both branches are reported. The condition may not
 * contain a quote or a brace, so a nested call or a translated branch is not
 * mistaken for copy, and only the copy-carrying attributes are read.
 */
const TERNARY_COPY_ATTR_PATTERN =
  /\b(?:aria-label|title|placeholder|alt|label|description)=\{[^{}'"`]*?\?\s*(['"])((?:(?!\1)[^\\\n])+)\1\s*:\s*(['"])((?:(?!\3)[^\\\n])+)\3\s*\}/g;

/**
 * The question asked before something is deleted (I18N-005). `confirm()` shows
 * its argument verbatim in a native dialog, so `confirm(`Remove ${name} from the
 * inventory?`)` asked a German parent in English, at the one moment the answer
 * cannot be taken back, and neither the backtick rule nor the quoted-string
 * rules read a confirm() argument.
 */
const CONFIRM_TEMPLATE_PATTERN = new RegExp(String.raw`\b(?:window\.)?confirm\(\s*` + TEMPLATE_BODY, 'g');
const CONFIRM_QUOTED_PATTERN = /\b(?:window\.)?confirm\(\s*(['"])((?:(?!\1)[^\\\n]|\\.)+)\1\s*\)/g;

/**
 * A prose argument to a helper that puts it in front of a user.
 *
 * Every name here was read before it was listed — `actionFailure` returns the
 * string as `{ error }` and 149 call sites toast it, `databaseUnavailable`
 * makes it a 503 body, `twimlSay` has a phone read it aloud, `readWarnings`
 * collects it into a `role="status"` region. This is a LIST rather than a
 * shape, because "a string passed to a function" also describes a table name,
 * a sort key and a log tag.
 *
 * Any argument position, because these helpers disagree about where the copy
 * goes: `actionFailure(err, 'Could not …')` in four files and
 * `actionFailure('close the account', t('…'), err)` in eighteen.
 */
const HELPER_PATTERN = new RegExp(
  String.raw`\b(?:actionFailure|describeActionError|describeDbError|databaseUnavailable`
  + String.raw`|buildFailure|twimlSay|setError|onError)\(([^)]{0,200}?)`
  // The opening quote must NOT be an escaped one, and the body may contain
  // escapes. Without both, `twimlSay('I\'m sorry, we\'re not able to take…')`
  // matched the fragment BETWEEN the two escaped apostrophes, and the lift
  // replaced that span — leaving an unterminated string literal in two route
  // handlers. tsc caught it, but only after the tool reported success.
  // A CAPITAL first letter. These helpers take both a user-facing message and a
  // developer-facing log tag, and the tags are lowercase verb phrases —
  // `actionFailure('close the account', t('…'), err)`. Without this the lift
  // translated 105 log tags, which would have printed server logs in whichever
  // language the visitor happened to be reading.
  + String.raw`(?<!\\)'([A-Z](?:[^'\\\n]|\\.){5,180})'`,
  'g');

// Fixed names: a browser dialog says exactly what it is called.
const DIALOG_PATTERN = /\b(?:window\.confirm|confirm|alert|prompt)\(\s*'([^'\\\n]{3,})'/g;

/**
 * The toast API is destructured, so its local names vary by file:
 *
 *   const { success, error: toastError } = useToast();
 *
 * A fixed list would have to guess. `toastError` covers 331 sites and `success`
 * 256, but `success(` and `error(` are ordinary enough words that matching them
 * everywhere would report identifiers in files that have no toast at all. So
 * the names are READ from the destructuring in each file, and matched only
 * there — no guessing, and no false positives from a same-named helper next
 * door.
 */
function toastPattern(source) {
  const names = new Set();
  for (const m of source.matchAll(/const\s*\{([^}]*)\}\s*=\s*useToast\(\)/g)) {
    for (const part of m[1].split(',')) {
      const name = part.includes(':') ? part.split(':')[1] : part;
      const clean = name.trim();
      if (/^[A-Za-z_$][\w$]*$/.test(clean)) names.add(clean);
    }
  }
  if (!names.size) return null;
  // All three quoting styles. Matching only `'...'` meant a toast written with
  // double quotes or as a template literal was invisible — and a template
  // literal is how every interpolated message in this codebase is written, so
  // "Photo is too large", "${item.name}: lent out" and 40 more were never
  // counted. The template branch captures the literal text; the `${...}` holes
  // inside it are left alone, and a string that is ONLY a hole fails
  // `looksLikeCopy` on its own.
  const n = [...names].join('|');
  return new RegExp(
    `\\b(?:${n})\\(\\s*(?:'([^'\\\\\\n]{3,})'|"([^"\\\\\\n]{3,})"|\`([^\`\\\\]{3,}?)\`)`,
    'g',
  );
}

// A JSX text node: between > and <, no braces (those are expressions, not copy).
//
// Newlines are ALLOWED inside the match on purpose. Copy that trails an inline
// element — `<Icon /> New family` followed by a newline and the closing tag — is
// extremely common in this codebase, and excluding \n here silently skipped
// every one of them, which made the scanner report clean files that were not.
// Whitespace is normalised below so multi-line prose reads as one string.
const TEXT_PATTERN = />([^<>{}]{3,})</g;

/**
 * Strings the repo has DECLARED identical in every language — brand names,
 * proper nouns, demo-data placeholders — read from the file that already
 * carries that decision. Without this the scanner reports "Bubaly" nine times
 * on the marketing pages and asks for it to be translated, which is exactly
 * what lib/i18n/messages/INVARIANT.txt exists to say it must not be.
 */
const INVARIANT = (() => {
  try {
    return new Set(
      readFileSync(join(ROOT, 'lib/i18n/messages/INVARIANT.txt'), 'utf8')
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('#')),
    );
  } catch {
    return new Set();
  }
})();

/**
 * Rules that detect a SLICE THROUGH AN EXPRESSION, not a string that is not
 * copy. They belong to `TEXT_PATTERN`, which cuts between a `>` and a `<` with
 * no delimiter, so `) : isActive ? (` arrives looking exactly like prose.
 *
 * They do NOT apply to a quoted literal. The quotes bound the string exactly —
 * it cannot be a fragment of something larger — and applying these to one hid
 * real copy for as long as the toast pattern has existed. `/\)\s*$/` alone hid
 * every message that ends on a parenthetical: "Photo is too large (max 25 MB)",
 * "Item name is too long (max 120 characters)", "Split must total 100%
 * (currently 40%)." Each shipped English to eleven locales while the ratchet
 * counted the surface and did not see them.
 */
const SLICE_ARTEFACTS = [
  /^\s*[)\]}]/,
  /[([{]\s*$/,
  /\)\s*$/,
];

export function looksLikeCopy(raw, delimited = false) {
  const s = raw.trim();
  if (INVARIANT.has(s)) return false;
  if (s.length < 3) return false;
  if (NOT_COPY.some((re) => re.test(s))) return false;
  if (!delimited && SLICE_ARTEFACTS.some((re) => re.test(s))) return false;
  if (!/[a-zA-Z]/.test(s)) return false;
  // Two or more words, or one substantial capitalised word.
  const words = s.split(/\s+/).filter(Boolean);
  if (words.length >= 2) return /[a-z]/.test(s);
  return /^[A-Z][a-z]{3,}$/.test(s);
}

/** Findings for one file. */
/**
 * Blank out comments, keeping every byte in place so line numbers still hold.
 *
 * A comment is not copy, and the scanner sliced through several as if it were:
 * `( // eslint-disable-next-line @next/next/no-img-element` and
 * `(no JS/hydration), shown only` are both fragments of a note to a reader of
 * the source. Excluding them shape by shape was a losing game — a comment can
 * say anything, including a whole English sentence — so they are removed before
 * anything is matched at all.
 *
 * `https://` is not a comment. The `:` before it is the whole difference.
 */
export function withoutComments(source) {
  const blank = (m) => m.replace(/[^\n]/g, ' ');
  return source
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(/(^|[^:\\])\/\/[^\n]*/g, (m, lead) => lead + blank(m.slice(lead.length)));
}

export function scanFile(file) {
  const source = withoutComments(readFileSync(file, 'utf8'));
  const findings = [];
  const seen = new Set();

  // `delimited` marks a string that came from a QUOTED literal rather than from
  // a slice between `>` and `<`. The bracket rules in NOT_COPY exist to catch
  // TEXT_PATTERN cutting through an expression — `) : isActive ? (` sits
  // between a `>` and a `<` exactly the way copy does. A quoted literal cannot
  // be such a slice: the quotes bound it exactly. Applying those rules to one
  // hid real copy, and `/\)\s*$/` alone hid every toast that ends on a
  // parenthetical — "Photo is too large (max 25 MB)", "Item name is too long
  // (max 120 characters)", and 20 more like them.
  const push = (value, index, delimited = false, testAs = null) => {
    // Collapse the indentation JSX leaves around a text node so `\n   New
    // family\n` and ` New family ` are recognised as the same string, and undo
    // the source's own string escapes: `'another family\\'s data'` is the JS
    // spelling of an apostrophe, not a backslash a reader should see. Reporting
    // the escaped form put a literal `family\\'s` into 29 catalogue values, which
    // is what every locale would then have rendered.
    const text = value.replace(/\\(['"\\])/g, '$1').replace(/\s+/g, ' ').trim();
    // A template literal is tested on its PROSE and reported whole. Its
    // `${...}` holes carry braces, which `NOT_COPY` rejects on sight — correct
    // for a JSX slice, wrong here, where the holes are interpolation and the
    // words around them are the copy. Testing the stripped form and reporting
    // the original keeps the rule and still hands a human the real string to
    // lift into the catalogue.
    const probe = testAs === null ? text : testAs.replace(/\\(['"\\])/g, '$1').replace(/\s+/g, ' ').trim();
    if (!looksLikeCopy(probe, delimited)) return;
    const key = `${text}@${index}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({ text, line: source.slice(0, index).split('\n').length });
  };

  // A JSX text node can only exist in a .tsx file. Running the rule over .ts
  // read `<em>${topicLabel}</em> — wrote:</p>` inside an HTML email template as
  // page copy — and that email goes to the operator, not to the visitor.
  if (file.endsWith('.tsx')) for (const m of source.matchAll(TEXT_PATTERN)) push(m[1], m.index ?? 0);
  if (file.endsWith('.tsx')) {
    for (const m of source.matchAll(TEMPLATE_COPY_ATTR_PATTERN)) push(m[2].replace(/\$\{[^}]*\}/g, '…'), m.index ?? 0);
    for (const m of source.matchAll(TEMPLATE_JSX_CHILD_PATTERN)) push(m[1].replace(/\$\{[^}]*\}/g, '…'), m.index ?? 0);
    for (const m of source.matchAll(TERNARY_COPY_ATTR_PATTERN)) { push(m[2], m.index ?? 0, true); push(m[4], m.index ?? 0, true); }
  }
  for (const m of source.matchAll(CONFIRM_TEMPLATE_PATTERN)) push(m[1].replace(/\$\{[^}]*\}/g, '…'), m.index ?? 0);
  for (const m of source.matchAll(CONFIRM_QUOTED_PATTERN)) push(m[2], m.index ?? 0);
  for (const m of source.matchAll(PROP_PATTERN)) {
    // `data-*` is machine state and `aria-hidden`/`aria-live` are enum values;
    // `aria-label` is the one ARIA attribute that carries a sentence.
    if (m[1].startsWith('data-')) continue;
    if (m[1].startsWith('aria-') && m[1] !== 'aria-label') continue;
    if (!NOT_COPY_PROPS.has(m[1])) push(m[2], m.index ?? 0);
  }
  for (const m of source.matchAll(DATA_PATTERN)) {
    if (!NOT_COPY_PROPS.has(m[1])) push(m[2], m.index ?? 0);
  }
  for (const [text, at] of arrayFindings(source)) push(text, at);
  for (const m of source.matchAll(DIALOG_PATTERN)) push(m[1], m.index ?? 0);
  for (const m of source.matchAll(ACTION_ERROR_PATTERN)) push(m[1], m.index ?? 0);
  for (const m of source.matchAll(TEMPLATE_ACTION_ERROR_PATTERN)) push(m[1].replace(/\$\{[^}]*\}/g, '…'), m.index ?? 0);
  for (const m of source.matchAll(HELPER_PATTERN)) push(m[2], m.index ?? 0);
  const toasts = toastPattern(source);
  // `delimited: true` — a quoted literal cannot be a slice through an
  // expression, so the bracket rules in SLICE_ARTEFACTS do not apply to it.
  if (toasts) {
    for (const m of source.matchAll(toasts)) {
      const text = m[1] ?? m[2] ?? m[3];
      if (!text) continue;
      const isTemplate = m[3] !== undefined;
      push(text, m.index ?? 0, true, isTemplate ? text.replace(/\$\{[^}]*\}/g, ' ') : null);
    }
  }

  return findings;
}

function filesUnder(paths) {
  const files = [];
  for (const p of paths) {
    const full = join(ROOT, p);
    try {
      const st = statSync(full);
      if (st.isDirectory()) walk(full, files);
      else if (/\.tsx?$/.test(full)) files.push(full);
    } catch {
      // A gated surface pointing at a path that no longer exists is a real
      // problem — say so rather than passing vacuously.
      console.error(`i18n-scan: path not found: ${p}`);
      process.exitCode = 1;
    }
  }
  return files;
}

/** How many files a scan of `paths` reads: the non-vacuity check counts these, not files with findings. */
export function scannedFileCount(paths) {
  return filesUnder(paths).length;
}

export function scanPaths(paths) {
  const results = [];
  for (const file of filesUnder(paths)) {
    const findings = scanFile(file);
    if (findings.length) results.push({ file: relative(ROOT, file).split(sep).join('/'), findings });
  }
  return results;
}

// ---- CLI ------------------------------------------------------------------
const isMain = process.argv[1] && process.argv[1].endsWith('i18n-scan.mjs');
if (isMain) {
  const args = process.argv.slice(2);
  const listAt = args.indexOf('--list');
  const surfaceAt = args.indexOf('--surface');

  if (listAt !== -1) {
    const paths = args.slice(listAt + 1).filter((a) => !a.startsWith('--'));
    const results = scanPaths(paths);
    let total = 0;
    for (const { file, findings } of results) {
      console.log(`\n${file}`);
      for (const f of findings) {
        console.log(`  ${String(f.line).padStart(4)}  ${f.text}`);
        total++;
      }
    }
    console.log(`\n${total} hardcoded string(s) across ${results.length} file(s)`);
  } else if (surfaceAt !== -1) {
    const name = args[surfaceAt + 1];
    const paths = GATED_SURFACES[name];
    if (!paths) {
      console.error(`Unknown surface "${name}". Known: ${Object.keys(GATED_SURFACES).join(', ')}`);
      process.exit(1);
    }
    const results = scanPaths(paths);
    const total = results.reduce((n, r) => n + r.findings.length, 0);
    if (total) {
      console.error(`\n${name}: ${total} hardcoded string(s) — this surface is gated as translated.\n`);
      for (const { file, findings } of results) {
        console.error(`  ${file}`);
        for (const f of findings) console.error(`    ${f.line}: ${f.text}`);
      }
      process.exit(1);
    }
    console.log(`${name}: clean`);
  } else {
    console.log('usage: node scripts/i18n-scan.mjs --list <paths...> | --surface <name>');
    process.exit(1);
  }
}
