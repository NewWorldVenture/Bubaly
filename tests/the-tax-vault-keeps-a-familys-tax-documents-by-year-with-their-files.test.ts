// components/modules/tax-vault-module.tsx — the Tax Document Vault. A parent
// files a tax document (a name, its tax year, a category, an optional amount,
// member, note and file), sees the family's documents grouped by year with the
// year's deductible total, opens a stored file, and deletes a document together
// with its file. Every control on the screen and in its dialog is driven here
// the way a user would: click, type, pick, submit; and the outcome is read back
// from the database, the bucket, the screen and the toasts.
//
// The REAL TaxVaultModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase and a documents bucket. Only module boundaries
// are replaced: the realtime hook, the Supabase client, app context, toast, the
// locale provider, the browser's popup helper and the UI primitives (plain host
// elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { usd } from '@/lib/finance/splits';
import { describeActionError, describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, form, has, nodes, render, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const tab = vi.hoisted(() => ({ opened: 0, navigated: [] as string[], cancelled: 0 }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
// The shared ErrorState with its retry button, so the retry is reachable as the
// user sees it (as tests/contacts-current-read-state.test.ts does).
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});
// The browser boundary: a tab pre-opened inside the tap, pointed at the signed
// URL once it is known, or closed when there is none.
vi.mock('@/lib/utils/open-url', () => ({
  preOpenWindow: () => {
    tab.opened += 1;
    return { navigate: (url: string) => { tab.navigated.push(url); }, cancel: () => { tab.cancelled += 1; } };
  },
}));

const { TaxVaultModule } = await import('@/components/modules/tax-vault-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const fail = { code: 'XX000', message: 'database unavailable' };
const ADA = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-2', display_name: 'Ben', role: 'parent', is_active: true, color: null, birthday: null };

let db: ReturnType<typeof createInMemorySupabase>;
/** What the browser's own "are you sure" answers, and what it was asked. */
let confirmAnswer: boolean;
let asked: string[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.storage = { objects: new Map(), refused: new Set() };
  h.toasts = { success: [], error: [] }; h.timeZone = 'UTC';
  h.app.members = [ADA, BEN];
  h.app.selfMember = ADA;
  Object.assign(h.app, { role: 'parent' });
  tab.opened = 0; tab.navigated = []; tab.cancelled = 0;
  confirmAnswer = true; asked = [];
  vi.stubGlobal('confirm', (question: string) => { asked.push(question); return confirmAnswer; });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(TaxVaultModule));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const bucket = () => [...(h.storage.objects.get('documents') ?? [])];
const writes = (table: string) => h.calls.filter((call) => call.table === table
  && call.calls.some((method) => method === 'insert' || method === 'update' || method === 'delete'));

/** The control inside the dialog's field with this label. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(form(tree)).find((node) => node.type === 'label'
    && (node.props.children as ReactNode[])[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`the field labelled ${label} holds no control`);
  return control;
}
const options = (select: Node) => nodes(select).filter((node) => node.type === 'option')
  .map((node) => [node.props.value, text(node)]);

/** The document's row on screen: its name's card, with its buttons. */
function card(tree: ReactNode, name: string): Node {
  const found = nodes(tree).find((node) => node.type === 'div'
    && typeof node.props.className === 'string' && node.props.className.includes('rounded-xl')
    && nodes(node).some((inner) => inner.type === 'button')
    && nodes(node).some((inner) => inner.type === 'p' && text(inner) === name));
  if (!found) throw new Error(`no document called ${name} on screen`);
  return found;
}
const yearHeadings = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'h4').map((node) => text(node));

const openForm = () => click(byName(screen(), t('taxVault.addDocument'), 'button'));
const typeName = (name: string) => change(field(screen(), t('taxVault.name')), name);
const saved = () => db.table('tax_documents');

const W2 = { id: 'doc-w2', family_id: FAMILY, tax_year: 2025, category: 'w2', name: '2025 W-2 Acme', amount_cents: 8_500_000, member_id: 'member-2', note: null, storage_path: `${FAMILY}/tax/2025/1-w2.pdf`, created_at: '2026-02-03T12:00:00Z' };
const GIFT = { id: 'doc-gift', family_id: FAMILY, tax_year: 2025, category: 'charity', name: 'Food bank gift', amount_cents: 12_000, member_id: null, note: null, storage_path: null, created_at: '2026-01-15T12:00:00Z' };
const CLINIC = { id: 'doc-clinic', family_id: FAMILY, tax_year: 2025, category: 'medical', name: 'Clinic invoice', amount_cents: 3_000, member_id: null, note: null, storage_path: null, created_at: '2026-01-10T12:00:00Z' };
const OLD = { id: 'doc-old', family_id: FAMILY, tax_year: 2023, category: 'return', name: '2023 return', amount_cents: null, member_id: null, note: null, storage_path: null, created_at: '2024-04-01T12:00:00Z' };

function seedVault() {
  db.seed('tax_documents', [W2, GIFT, CLINIC, OLD]);
  h.storage.objects.set('documents', new Set([W2.storage_path]));
}

describe('the tax vault', () => {
  it('CONTROL-30BC92731C14 a failed read shows the error with a retry that re-reads the documents', async () => {
    seedVault();
    h.readErrors = { tax_documents: 'network down' };
    const broken = screen();
    expect(text(nodes(broken).find((node) => node.props.role === 'alert'))).toContain(t('taxVaultModule.couldNotLoadTaxDocuments'));
    expect(has(broken, W2.name)).toBe(false);

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual(['tax_documents']);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(has(healed, W2.name)).toBe(true);
  });

  it('an empty vault says so, and a filled one lists each year newest first with its deductible total', () => {
    const empty = screen();
    expect(has(empty, t('taxVault.noTaxDocumentsYet'))).toBe(true);
    expect(has(empty, t('taxVaultModule.securelyStoreW2s1099s'))).toBe(true);

    seedVault();
    h.rows = {};
    const tree = screen();
    expect(has(tree, t('taxVault.noTaxDocumentsYet'))).toBe(false);
    const headings = yearHeadings(tree);
    expect(headings).toHaveLength(2);
    expect(headings[0]).toMatch(/^2025 · 3\b/);
    expect(headings[1]).toMatch(/^2023 · 1\b/);
    // Charity and medical count toward the deductible total; the W-2 does not.
    expect(has(tree, `${t('taxVault.deductibleLogged')} ${usd(15_000, 'en-US')}`)).toBe(true);
    expect(text(tree).split(t('taxVault.deductibleLogged'))).toHaveLength(2);
    const w2 = text(card(tree, W2.name));
    // The filed date carries its year: the vault keeps documents for years.
    expect(w2).toBe(`${W2.name}W-2 · ${usd(8_500_000, 'en-US')} · Ben · Feb 3, 2026`);
    expect(text(card(tree, OLD.name))).toBe(`${OLD.name}Return · Apr 1, 2024`);
  });

  it('CONTROL-9CE701C636CF the Add document button opens a blank dialog on the family\'s current tax year', async () => {
    // 03:00 UTC on New Year's Day is still 2026 in the family's Los Angeles.
    vi.setSystemTime(new Date('2027-01-01T03:00:00Z'));
    h.timeZone = 'America/Los_Angeles';
    expect(dialogs(screen())).toHaveLength(0);

    await openForm();

    const tree = screen();
    expect(dialogs(tree)).toHaveLength(1);
    expect(dialogs(tree)[0].props['aria-label']).toBe(t('taxVault.addTaxDocument'));
    expect(field(tree, t('taxVault.name')).props.value).toBe('');
    expect(field(tree, t('taxVault.taxYear')).props.value).toBe('2026');
    expect(field(tree, t('taxVault.category')).props.value).toBe('receipt');
    expect(field(tree, t('taxVault.amountOptional')).props.value).toBe('');
    expect(field(tree, t('taxVault.memberOptional')).props.value).toBe('');
    expect(field(tree, t('taxVault.note')).props.value).toBe('');
  });

  describe('a document row', () => {
    it('CONTROL-0BB03AA31B5F the download button opens the stored file in the tab it pre-opened, and reports a file that cannot be opened', async () => {
      seedVault();
      const tree = screen();
      // Only the document with a file has one.
      expect(allByName(tree, t('taxVault.download'), 'button')).toHaveLength(1);
      const download = byName(card(tree, W2.name), t('taxVault.download'), 'button');

      await click(download);
      expect(tab.opened).toBe(1);
      expect(tab.navigated).toEqual([`https://signed.invalid/documents/${W2.storage_path}`]);
      expect(tab.cancelled).toBe(0);
      expect(h.toasts.error).toEqual([]);

      // The object is gone from the bucket: the blank tab is closed and the failure is said.
      h.storage.objects.set('documents', new Set());
      await click(download);
      expect(tab.opened).toBe(2);
      expect(tab.navigated).toHaveLength(1);
      expect(tab.cancelled).toBe(1);
      expect(h.toasts.error).toEqual([describeActionError({ message: 'Object not found' }, 'Could not create a link')]);
      expect(h.toasts.error[0]).not.toBe('');
    });

    it('CONTROL-81FB8EECBBCD the delete button asks first, then removes the file and the row, and keeps both when the file or the row cannot be removed', async () => {
      seedVault();
      const remove = () => click(byName(card(screen(), W2.name), t('taxVault.delete'), 'button'));
      expect(allByName(screen(), t('taxVault.delete'), 'button')).toHaveLength(4);

      // Declined: nothing is touched.
      confirmAnswer = false;
      await remove();
      expect(asked).toEqual([t('taxVaultModule.deleteThisDocument')]);
      expect(bucket()).toEqual([W2.storage_path]);
      expect(saved()).toHaveLength(4);
      expect(writes('tax_documents')).toHaveLength(0);

      // The bucket refuses the file: the row stays, so the file is still reachable.
      confirmAnswer = true;
      h.storage.refused.add(W2.storage_path);
      await remove();
      expect(h.toasts.error).toEqual(['The file could not be removed.']);
      expect(saved()).toHaveLength(4);
      expect(writes('tax_documents')).toHaveLength(0);
      h.storage.refused.clear();

      // The database fails on a document with no file: the failure is said.
      h.fault = (table, calls) => (table === 'tax_documents' && calls.includes('delete') ? fail : null);
      await click(byName(card(screen(), GIFT.name), t('taxVault.delete'), 'button'));
      expect(h.toasts.error).toEqual(['The file could not be removed.', describeDbError(fail)]);
      expect(saved()).toHaveLength(4);
      expect(h.toasts.success).toEqual([]);
      h.fault = null;

      // Confirmed: the file goes, then its row; the others are untouched.
      await remove();
      expect(bucket()).toEqual([]);
      expect(saved().map((row) => row.id)).toEqual(['doc-gift', 'doc-clinic', 'doc-old']);
      expect(h.toasts.success).toEqual([t('taxVaultModule.deleted')]);
      // And the screen shows it gone: the vault's table sends no realtime events.
      const after = screen();
      expect(has(after, W2.name)).toBe(false);
      expect(has(after, GIFT.name)).toBe(true);
      expect(allByName(after, t('taxVault.delete'), 'button')).toHaveLength(3);
      expect(yearHeadings(after)[0]).toMatch(/^2025 · 2\b/);
    });

    it('CONTROL-88FCF02392F7 the download icon is decoration inside the named download button', () => {
      seedVault();
      const download = byName(card(screen(), W2.name), t('taxVault.download'), 'button');
      expect(download.props['aria-label']).toBe(t('taxVault.download'));
      expect(text(download)).toBe('');
    });
  });

  describe('the add dialog', () => {
    it('CONTROL-E5AD5953DE8D closing the dialog dismisses it without saving', async () => {
      await openForm();
      typeName('Half typed');
      const dialog = dialogs(screen())[0];
      expect(dialog.props['aria-label']).toBe(t('taxVault.addTaxDocument'));

      (dialog.props.onClose as () => void)();

      expect(dialogs(screen())).toHaveLength(0);
      expect(saved()).toEqual([]);
      expect(writes('tax_documents')).toHaveLength(0);
    });

    it('CONTROL-DBD4E750C6D3 submitting the form files the document with everything typed, closes the dialog and says so', async () => {
      await openForm();
      typeName('  1099-INT Globex  ');
      change(field(screen(), t('taxVault.taxYear')), '2025');
      change(field(screen(), t('taxVault.category')), '1099');
      change(field(screen(), t('taxVault.amountOptional')), '1234.56');
      change(field(screen(), t('taxVault.memberOptional')), 'member-2');
      change(field(screen(), t('taxVault.fileOptionalStoredPrivately')), [{ name: 'globex 1099.pdf', size: 4096, type: 'application/pdf' }]);
      change(field(screen(), t('taxVault.note')), '  Box 3  ');

      await submit(form(screen()));

      expect(saved()).toHaveLength(1);
      expect(saved()[0]).toMatchObject({
        family_id: FAMILY, created_by: 'user-1', name: '1099-INT Globex', tax_year: 2025, category: '1099',
        amount_cents: 123_456, member_id: 'member-2', note: 'Box 3',
      });
      expect(saved()[0].storage_path).toMatch(new RegExp(`^${FAMILY}/tax/2025/\\d+-globex_1099\\.pdf$`));
      expect(bucket()).toEqual([saved()[0].storage_path]);
      expect(h.toasts.success).toEqual([t('taxVaultModule.documentSaved')]);
      expect(h.toasts.error).toEqual([]);
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      // The vault shows the new document without a reload, with a way to open its file.
      expect(has(after, t('taxVault.noTaxDocumentsYet'))).toBe(false);
      expect(yearHeadings(after)).toHaveLength(1);
      expect(yearHeadings(after)[0]).toMatch(/^2025 · 1\b/);
      expect(text(card(after, '1099-INT Globex'))).toContain(`1099 · ${usd(123_456, 'en-US')} · Ben · `);
      expect(allByName(card(after, '1099-INT Globex'), t('taxVault.download'), 'button')).toHaveLength(1);
    });

    it('a blank name is refused out loud, and nothing is filed or uploaded', async () => {
      await openForm();
      typeName('   ');
      change(field(screen(), t('taxVault.fileOptionalStoredPrivately')), [{ name: 'orphan.pdf', size: 1024, type: 'application/pdf' }]);

      await submit(form(screen()));

      expect(h.toasts.error).toEqual([t('actions.enterAName')]);
      expect(h.toasts.success).toEqual([]);
      expect(saved()).toEqual([]);
      expect(bucket()).toEqual([]);
      expect(dialogs(screen())).toHaveLength(1);
    });

    it('a document with only a name is filed under this year as a receipt, with nothing else', async () => {
      await openForm();
      typeName('Hardware store');

      await submit(form(screen()));

      expect(saved()).toHaveLength(1);
      expect(saved()[0]).toMatchObject({
        name: 'Hardware store', tax_year: 2026, category: 'receipt',
        amount_cents: null, member_id: null, note: null, storage_path: null,
      });
      expect(bucket()).toEqual([]);
    });

    it('a failed save says why, keeps the dialog and what was typed, and files nothing', async () => {
      h.fault = (table, calls) => (table === 'tax_documents' && calls.includes('insert') ? fail : null);
      await openForm();
      typeName('Kept on failure');

      await submit(form(screen()));

      expect(h.toasts.error).toEqual([describeDbError(fail)]);
      expect(h.toasts.success).toEqual([]);
      expect(saved()).toEqual([]);
      const tree = screen();
      expect(dialogs(tree)).toHaveLength(1);
      expect(field(tree, t('taxVault.name')).props.value).toBe('Kept on failure');
    });

    it('CONTROL-5154689EE678 the name field takes what is typed and is saved trimmed', async () => {
      await openForm();
      const name = field(screen(), t('taxVault.name'));
      expect(name.type).toBe('input');
      expect(name.props.placeholder).toBe(t('taxVault.2025W2AcmeCorp'));

      change(name, '  Property tax bill  ');
      expect(field(screen(), t('taxVault.name')).props.value).toBe('  Property tax bill  ');

      await submit(form(screen()));
      expect(saved().map((row) => row.name)).toEqual(['Property tax bill']);
    });

    it('CONTROL-E3B9B92A3C70 the tax year field files the document under the year typed and refuses a year outside 1900 to next year', async () => {
      await openForm();
      typeName('Amended return');
      const year = field(screen(), t('taxVault.taxYear'));
      expect(year.type).toBe('input');
      expect(year.props.type).toBe('number');
      expect(year.props.value).toBe('2026');

      change(year, '2028');
      expect(field(screen(), t('taxVault.taxYear')).props.value).toBe('2028');
      await submit(form(screen()));
      expect(h.toasts.error).toEqual([t('taxVaultModule.taxYearOutOfRange', { min: 1900, max: 2027 })]);
      expect(saved()).toEqual([]);
      expect(dialogs(screen())).toHaveLength(1);

      change(field(screen(), t('taxVault.taxYear')), '1899');
      await submit(form(screen()));
      expect(h.toasts.error).toHaveLength(2);
      expect(saved()).toEqual([]);

      change(field(screen(), t('taxVault.taxYear')), '2019');
      await submit(form(screen()));
      expect(saved().map((row) => row.tax_year)).toEqual([2019]);
    });

    it('CONTROL-010133B579E6 the category select offers every tax category and saves the one picked', async () => {
      await openForm();
      typeName('Clinic invoice');
      const category = field(screen(), t('taxVault.category'));
      expect(category.type).toBe('select');
      expect(category.props.value).toBe('receipt');
      expect(options(category).map(([value]) => value)).toEqual(['w2', '1099', 'receipt', 'deduction', 'statement', 'return', 'property', 'charity', 'medical', 'other']);

      change(category, 'medical');
      expect(field(screen(), t('taxVault.category')).props.value).toBe('medical');

      await submit(form(screen()));
      expect(saved().map((row) => row.category)).toEqual(['medical']);
    });

    it('CONTROL-6B032350D8CB the amount field takes dollars and cents, saves them as cents, and refuses more than the column holds', async () => {
      await openForm();
      typeName('Settlement');
      const amount = field(screen(), t('taxVault.amountOptional'));
      expect(amount.type).toBe('input');
      expect(amount.props.type).toBe('number');
      expect(amount.props.inputMode).toBe('decimal');
      expect(amount.props.step).toBe('0.01');

      change(amount, '21474836.48');
      await submit(form(screen()));
      expect(h.toasts.error).toEqual([t('taxVaultModule.amountTooLarge', { max: usd(2_147_483_647, 'en-US') })]);
      expect(saved()).toEqual([]);
      expect(dialogs(screen())).toHaveLength(1);

      change(field(screen(), t('taxVault.amountOptional')), '19.99');
      expect(field(screen(), t('taxVault.amountOptional')).props.value).toBe('19.99');
      await submit(form(screen()));
      expect(saved().map((row) => row.amount_cents)).toEqual([1999]);
    });

    it('CONTROL-C0F469F69DAD the member select offers nobody and each family member and saves the one picked', async () => {
      await openForm();
      typeName('Ben\'s W-2');
      const member = field(screen(), t('taxVault.memberOptional'));
      expect(member.type).toBe('select');
      expect(member.props.value).toBe('');
      expect(options(member)).toEqual([['', t('taxVault.none')], ['member-1', 'Ada'], ['member-2', 'Ben']]);

      change(member, 'member-2');
      expect(field(screen(), t('taxVault.memberOptional')).props.value).toBe('member-2');

      await submit(form(screen()));
      expect(saved().map((row) => row.member_id)).toEqual(['member-2']);
    });

    it('CONTROL-D238CFACFA6A the file field uploads the chosen file under the tax year and stores its path, and a file too large is refused', async () => {
      await openForm();
      typeName('Brokerage statement');
      change(field(screen(), t('taxVault.taxYear')), '2024');
      const file = field(screen(), t('taxVault.fileOptionalStoredPrivately'));
      expect(file.type).toBe('input');
      expect(file.props.type).toBe('file');

      change(file, [{ name: 'huge.pdf', size: 25 * 1024 * 1024 + 1, type: 'application/pdf' }]);
      await submit(form(screen()));
      expect(h.toasts.error).toEqual(['File is too large (25 MB limit).']);
      expect(saved()).toEqual([]);
      expect(bucket()).toEqual([]);
      expect(dialogs(screen())).toHaveLength(1);

      change(field(screen(), t('taxVault.fileOptionalStoredPrivately')), [{ name: 'statement.pdf', size: 2048, type: 'application/pdf' }]);
      await submit(form(screen()));
      expect(saved()).toHaveLength(1);
      expect(saved()[0].storage_path).toMatch(new RegExp(`^${FAMILY}/tax/2024/\\d+-statement\\.pdf$`));
      expect(bucket()).toEqual([saved()[0].storage_path]);
    });

    it('CONTROL-03EE24129EED the note field takes what is typed and is saved trimmed', async () => {
      await openForm();
      typeName('Daycare receipts');
      const note = field(screen(), t('taxVault.note'));
      expect(note.type).toBe('textarea');
      expect(note.props.value).toBe('');

      change(note, '  Ask the accountant about the credit  ');
      expect(field(screen(), t('taxVault.note')).props.value).toBe('  Ask the accountant about the credit  ');

      await submit(form(screen()));
      expect(saved().map((row) => row.note)).toEqual(['Ask the accountant about the credit']);
    });

    it('CONTROL-1646B781B184 the Cancel button closes the dialog, saves nothing and forgets what was typed', async () => {
      await openForm();
      typeName('Never mind');
      const cancel = byName(form(screen()), t('taxVault.cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(screen())).toHaveLength(0);
      expect(saved()).toEqual([]);
      expect(writes('tax_documents')).toHaveLength(0);
      await openForm();
      expect(field(screen(), t('taxVault.name')).props.value).toBe('');
    });

    it('CONTROL-81972A770DD3 the Save button is the form\'s submit and is busy and disabled while the document is being saved', async () => {
      h.fault = (table, calls) => (table === 'tax_documents' && calls.includes('insert') ? fail : null);
      await openForm();
      typeName('Slow save');
      const save = () => byName(form(screen()), t('taxVault.save'), 'button');
      expect(save().props.type).toBe('submit');
      expect(save().props.disabled).toBe(false);
      expect(save().props['data-loading']).toBe(false);

      const saving = (form(screen()).props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {}, currentTarget: {} });
      expect(save().props.disabled).toBe(true);
      expect(save().props['data-loading']).toBe(true);
      await saving;

      // The save failed: the button is ready for another try.
      expect(h.toasts.error).toEqual([describeDbError(fail)]);
      expect(save().props.disabled).toBe(false);
      expect(save().props['data-loading']).toBe(false);

      h.fault = null;
      await submit(form(screen()));
      expect(saved().map((row) => row.name)).toEqual(['Slow save']);
      expect(dialogs(screen())).toHaveLength(0);
    });
  });
});
