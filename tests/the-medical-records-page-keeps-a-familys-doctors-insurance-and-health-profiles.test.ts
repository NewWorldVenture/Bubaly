// components/modules/medical-records-module.tsx — /dashboard/medical and
// /dashboard/dental. A parent or adult adds and edits the family's doctors (or
// dentists), insurance cards with their photos, and each member's health
// profile, and opens two printable sheets: a provider info file and an
// "At the Doctor" check-in sheet. Anyone else reads what is theirs to read.
//
// Every control on the page, driven the way a person would, against the REAL
// module and the REAL print sheets (tests/helpers/module-harness.tsx): an
// in-memory database that applies each write's filters, a documents bucket,
// and the real en-US catalogue. Only module boundaries are stand-ins: the
// Supabase client, the realtime hook, the app context, toasts and the confirm
// dialog.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', async () => (await import('./helpers/module-harness')).confirmModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);

const { MedicalRecordsModule } = await import('@/components/modules/medical-records-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
let db: ReturnType<typeof createInMemorySupabase>;

const PARENT = { id: 'member-parent', display_name: 'Ada', role: 'parent', user_id: 'user-1', is_active: true, color: null, birthday: null };
const CHILD = { id: 'member-child', display_name: 'Bo', role: 'child', user_id: 'user-child', is_active: true, color: null, birthday: null };

function viewAs(self: typeof PARENT, role: string) {
  h.app.members = [PARENT, CHILD];
  h.app.selfMember = self;
  h.app.userId = self.user_id;
  (h.app as Record<string, unknown>).role = role;
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.storage = { objects: new Map(), refused: new Set() };
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  viewAs(PARENT, 'parent');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

let kind: 'medical' | 'dental' = 'medical';
beforeEach(() => { kind = 'medical'; });
const screen = () => render(h.hooks, createElement(MedicalRecordsModule, { kind }));
const k = (name: string) => t(`medicalRecordsModule.${kind}.${name}`);

const dialog = (tree: ReactNode, title: string): Node => {
  const found = nodes(tree).find((node) => node.props.role === 'dialog' && node.props['aria-label'] === title);
  if (!found) throw new Error(`no dialog titled ${title}`);
  return found;
};
const hasDialog = (tree: ReactNode, title: string) => nodes(tree).some((node) => node.props.role === 'dialog' && node.props['aria-label'] === title);

/** The control a Field labels: the input, select or textarea inside the <label> whose own text is `label`. */
function field(scope: ReactNode, label: string): Node {
  const owner = nodes(scope).find((node) => {
    if (node.type !== 'label') return false;
    const children = node.props.children as ReactNode;
    return Array.isArray(children) && children[0] === label;
  });
  if (!owner) throw new Error(`no field labelled ${label}`);
  const control = nodes(owner.props.children as ReactNode).find((node) => ['input', 'select', 'textarea'].includes(String(node.type)));
  if (!control) throw new Error(`the field labelled ${label} holds no control`);
  return control;
}

/** The checkbox in the <label> that reads `label`. */
function checkbox(scope: ReactNode, label: string): { label: Node; input: Node } {
  const owner = nodes(scope).find((node) => node.type === 'label' && text(node).trim() === label);
  if (!owner) throw new Error(`no checkbox labelled ${label}`);
  const input = nodes(owner.props.children as ReactNode).find((node) => node.type === 'input' && node.props.type === 'checkbox');
  if (!input) throw new Error(`the label ${label} holds no checkbox`);
  return { label: owner, input };
}

/** The open print sheet (ProviderInfoSheet or CheckInSheet), or null. */
const printSheet = (tree: ReactNode): Node | null => nodes(tree).find((node) => String(node.props.className ?? '').includes('print-sheet')) ?? null;
const sheetText = (tree: ReactNode): string => {
  const sheet = printSheet(tree);
  if (!sheet) throw new Error('no print sheet is open');
  return text(sheet);
};

const tick = (box: Node, checked: boolean) => (box.props.onChange as (event: unknown) => void)({ target: { checked } });
const classed = (tree: ReactNode, name: string, cls: string) => allByName(tree, name, 'button').filter((node) => String(node.props.className ?? '').includes(cls));

const provider = (over: Record<string, unknown> = {}) => ({
  id: 'prov-1', family_id: FAMILY, kind: 'medical', member_id: CHILD.id, name: 'Dr. Sarah Patel', specialty: 'Pediatrician',
  practice_name: 'Oak Clinic', phone: '555-0100', fax: null, email: null, address: null, is_primary: true, notes: null, ...over,
});
const policy = (over: Record<string, unknown> = {}) => ({
  id: 'pol-1', family_id: FAMILY, kind: 'medical', member_id: CHILD.id, insurer: 'Blue Shield', plan_name: 'PPO', plan_type: null,
  policy_number: 'XYZ1', group_number: 'GRP-1', rx_bin: null, rx_pcn: null, rx_group: null, customer_service_phone: '800-555-1000',
  effective_date: null, is_primary: true, notes: null, front_image_path: null, back_image_path: null, ...over,
});

describe('the page header', () => {
  it('CONTROL-5F182E9C70AB the At the Doctor button opens the check-in picker listing yourself and each member', async () => {
    const tree = screen();
    expect(hasDialog(tree, t('medicalRecords.atTheDoctorCheckIn'))).toBe(false);
    await click(byName(tree, t('medicalRecords.atTheDoctor'), 'button'));
    const picker = dialog(screen(), t('medicalRecords.atTheDoctorCheckIn'));
    expect(has(picker, `${PARENT.display_name} (Me)`)).toBe(true);
    expect(has(picker, CHILD.display_name)).toBe(true);
  });

  it('CONTROL-692D6C648744 the check-in picker dialog closes from its own close without opening a sheet', async () => {
    await click(byName(screen(), t('medicalRecords.atTheDoctor'), 'button'));
    (dialog(screen(), t('medicalRecords.atTheDoctorCheckIn')).props.onClose as () => void)();
    const tree = screen();
    expect(hasDialog(tree, t('medicalRecords.atTheDoctorCheckIn'))).toBe(false);
    expect(allByName(tree, t('printSheet.close'))).toHaveLength(0);
  });

  it('CONTROL-C5593D4DB6DB CONTROL-42854FDAA630 picking yourself opens your check-in sheet, with the family policy, and its Close shuts it', async () => {
    db.seed('insurance_policies', [policy({ id: 'pol-family', member_id: null, insurer: 'Family Mutual' })]);
    db.seed('medical_profiles', [{ id: 'mp-parent', family_id: FAMILY, member_id: PARENT.id, allergies: 'Latex', blood_type: 'O+' }]);
    await click(byName(screen(), t('medicalRecords.atTheDoctor'), 'button'));
    const me = nodes(dialog(screen(), t('medicalRecords.atTheDoctorCheckIn'))).filter((node) => node.type === 'button')[0];
    expect(text(me)).toContain(`${PARENT.display_name} (Me)`);
    await click(me);

    const tree = screen();
    expect(hasDialog(tree, t('medicalRecords.atTheDoctorCheckIn'))).toBe(false);
    const sheet = sheetText(tree);
    expect(sheet).toContain(PARENT.display_name);
    expect(sheet).toContain('Family Mutual');
    expect(sheet).toContain('Latex');
    expect(sheet).toContain('O+');

    await click(byName(tree, t('printSheet.close'), 'button'));
    const after = screen();
    expect(allByName(after, t('printSheet.close'))).toHaveLength(0);
    expect(printSheet(after)).toBeNull();
  });

  it('CONTROL-9D084022CB3D picking another member opens their check-in sheet with their own policy, providers and medications', async () => {
    db.seed('insurance_policies', [policy({ id: 'pol-family', member_id: null, insurer: 'Family Mutual', is_primary: false }), policy({ insurer: 'Child Care Health' })]);
    db.seed('health_providers', [provider()]);
    db.seed('medications', [{ id: 'med-1', family_id: FAMILY, member_id: CHILD.id, name: 'Albuterol', dosage: '2 puffs', is_active: true }]);
    await click(byName(screen(), t('medicalRecords.atTheDoctor'), 'button'));
    const buttons = nodes(dialog(screen(), t('medicalRecords.atTheDoctorCheckIn'))).filter((node) => node.type === 'button');
    expect(buttons).toHaveLength(2);
    expect(text(buttons[1])).toContain(CHILD.display_name);
    await click(buttons[1]);

    const sheet = sheetText(screen());
    expect(sheet).toContain(CHILD.display_name);
    expect(sheet).toContain('Child Care Health');
    expect(sheet).not.toContain('Family Mutual');
    expect(sheet).toContain('Dr. Sarah Patel');
    expect(sheet).toContain('Albuterol 2 puffs');
  });

  it('CONTROL-55C7D946F9D2 the header Add Doctor button opens a blank Add Doctor form', async () => {
    const tree = screen();
    const header = allByName(tree, k('add'), 'button').filter((node) => !node.props.className);
    expect(header).toHaveLength(1);
    await click(header[0]);
    const form = dialog(screen(), k('add'));
    expect(field(form, t('medicalRecords.name')).props.value).toBe('');
    expect(field(form, t('medicalRecords.belongsTo')).props.value).toBe('');
  });

  it('a reader who is not a parent or adult gets no add, edit, delete or check-in controls, and is told the page is view only', () => {
    db.seed('insurance_policies', [policy()]);
    db.seed('health_providers', [provider()]);
    viewAs(CHILD, 'child');
    const tree = screen();
    expect(has(tree, t('medicalRecords.viewOnly'))).toBe(true);
    expect(allByName(tree, t('medicalRecords.atTheDoctor'))).toHaveLength(0);
    expect(allByName(tree, k('add'))).toHaveLength(0);
    expect(allByName(tree, t('medicalRecords.addInsurance'))).toHaveLength(0);
    expect(allByName(tree, t('a11y.edit'))).toHaveLength(0);
    expect(allByName(tree, t('a11y.delete'))).toHaveLength(0);
    // The child reads their own card and their own doctor.
    expect(has(tree, 'Blue Shield')).toBe(true);
    expect(has(tree, 'Dr. Sarah Patel')).toBe(true);
  });
});

describe('insurance cards', () => {
  it('CONTROL-BB1F169F00D5 the section\'s + Add insurance link opens a blank Add insurance form', async () => {
    const links = classed(screen(), t('medicalRecords.addInsurance'), 'text-brand-text');
    expect(links).toHaveLength(1);
    await click(links[0]);
    const form = dialog(screen(), t('medicalRecords.addInsuranceTitle'));
    expect(field(form, t('medicalRecords.insurer')).props.value).toBe('');
    expect(checkbox(form, t('medicalRecords.primaryPlan')).input.props.checked).toBe(true);
  });

  it('CONTROL-4E5750AD95B8 the empty state\'s Add insurance button opens the same blank form', async () => {
    const tree = screen();
    expect(has(tree, t('medicalRecords.noInsuranceOnFile'))).toBe(true);
    const cta = classed(tree, t('medicalRecords.addInsurance'), 'btn-cta');
    expect(cta).toHaveLength(1);
    await click(cta[0]);
    expect(hasDialog(screen(), t('medicalRecords.addInsuranceTitle'))).toBe(true);
  });

  it('CONTROL-D5B4CAC57DEA a card\'s Edit pencil opens Edit insurance filled from that policy', async () => {
    db.seed('insurance_policies', [policy({ rx_bin: '610014' })]);
    const edit = allByName(screen(), t('a11y.edit'), 'button')[0];
    await click(edit);
    const form = dialog(screen(), t('medicalRecords.editInsurance'));
    expect(field(form, t('medicalRecords.insurer')).props.value).toBe('Blue Shield');
    expect(field(form, t('medicalRecords.covers')).props.value).toBe(CHILD.id);
    expect(field(form, t('medicalRecords.rxBin')).props.value).toBe('610014');
    expect(byName(form, t('medicalRecordsModule.saveChanges'), 'button').props.disabled).toBe(false);
  });

  it('CONTROL-3A39B99760CB a card\'s Delete asks first, deletes on yes, keeps on no, and reports a failed delete', async () => {
    db.seed('insurance_policies', [policy()]);
    h.confirmAnswer = false;
    await click(allByName(screen(), t('a11y.delete'), 'button')[0]);
    expect(db.table('insurance_policies')).toHaveLength(1);

    h.confirmAnswer = true;
    h.fault = (table, calls) => (table === 'insurance_policies' && calls.includes('delete') ? { message: 'boom' } : null);
    await click(allByName(screen(), t('a11y.delete'), 'button')[0]);
    expect(db.table('insurance_policies')).toHaveLength(1);
    expect(h.toasts.error).toContain(t('medicalRecordsModule.couldNotDelete'));
    expect(has(screen(), 'Blue Shield')).toBe(true);

    h.fault = null;
    await click(allByName(screen(), t('a11y.delete'), 'button')[0]);
    expect(db.table('insurance_policies')).toEqual([]);
    expect(h.toasts.success).toContain(t('medicalRecordsModule.deleted'));
    // insurance_policies is not in the realtime publication: the card leaves the page here.
    expect(has(screen(), 'Blue Shield')).toBe(false);
  });

  it('CONTROL-8DA7DF35B5C7 the insurance dialog is titled for add or edit and closes from its own close without saving', async () => {
    await click(classed(screen(), t('medicalRecords.addInsurance'), 'text-brand-text')[0]);
    const form = dialog(screen(), t('medicalRecords.addInsuranceTitle'));
    change(field(form, t('medicalRecords.insurer')), 'Unsaved Insurer');
    (dialog(screen(), t('medicalRecords.addInsuranceTitle')).props.onClose as () => void)();
    await settle();
    expect(hasDialog(screen(), t('medicalRecords.addInsuranceTitle'))).toBe(false);
    expect(db.table('insurance_policies')).toEqual([]);
  });

  it('CONTROL-FE0635D9C270 CONTROL-09DE0B84EB94 CONTROL-CB7028B7A365 CONTROL-F22B4D3BFBEF CONTROL-D1D1365EAE74 CONTROL-0793428E46ED CONTROL-5AE6D3AE3240 CONTROL-F6BD84A3D658 CONTROL-5F5047B6B677 CONTROL-F61EFF03912E CONTROL-5B73DE71B524 CONTROL-7DDF3A6CF503 CONTROL-F62433AEA1E4 every insurance field typed in is what Add Insurance saves', async () => {
    await click(classed(screen(), t('medicalRecords.addInsurance'), 'text-brand-text')[0]);
    const title = t('medicalRecords.addInsuranceTitle');
    const form = () => dialog(screen(), title);
    // Save waits for an insurer.
    expect(byName(form(), t('medicalRecordsModule.addInsurance'), 'button').props.disabled).toBe(true);

    const entries: [string, string][] = [
      ['medicalRecords.covers', CHILD.id],
      ['medicalRecords.insurer', 'Aetna'],
      ['medicalRecords.planName', 'Choice POS II'],
      ['medicalRecords.memberPolicy', 'W123456789'],
      ['medicalRecords.group', 'GRP-77'],
      ['medicalRecords.rxBin', '610502'],
      ['medicalRecords.rxPcn', 'ADV'],
      ['medicalRecords.rxGroup', 'RX7788'],
      ['medicalRecords.memberServicesPhone', '800-872-3862'],
      ['medicalRecords.effectiveDate', '2026-01-01'],
    ];
    for (const [label, value] of entries) {
      const control = field(form(), t(label));
      change(control, value);
      expect(field(form(), t(label)).props.value).toBe(value);
    }
    const primary = checkbox(form(), t('medicalRecords.primaryPlan'));
    expect(primary.label.type).toBe('label');
    tick(primary.input, false);
    expect(checkbox(form(), t('medicalRecords.primaryPlan')).input.props.checked).toBe(false);

    const save = byName(form(), t('medicalRecordsModule.addInsurance'), 'button');
    expect(save.props.disabled).toBe(false);
    await click(save);

    expect(h.toasts.success).toContain(t('medicalRecordsModule.insuranceSaved'));
    expect(hasDialog(screen(), title)).toBe(false);
    expect(db.table('insurance_policies')).toHaveLength(1);
    expect(db.table('insurance_policies')[0]).toMatchObject({
      family_id: FAMILY, kind: 'medical', created_by: PARENT.user_id, member_id: CHILD.id, insurer: 'Aetna', plan_name: 'Choice POS II',
      policy_number: 'W123456789', group_number: 'GRP-77', rx_bin: '610502', rx_pcn: 'ADV', rx_group: 'RX7788',
      customer_service_phone: '800-872-3862', effective_date: '2026-01-01', is_primary: false,
    });
    // The new card is on the page without a reload.
    expect(has(screen(), 'Aetna')).toBe(true);
    expect(has(screen(), 'Choice POS II')).toBe(true);
  });

  it('CONTROL-F62433AEA1E4 Save Changes on an edited policy updates it, and a failed save keeps the form open and says so', async () => {
    db.seed('insurance_policies', [policy()]);
    await click(allByName(screen(), t('a11y.edit'), 'button')[0]);
    const title = t('medicalRecords.editInsurance');
    change(field(dialog(screen(), title), t('medicalRecords.planName')), 'HMO');

    h.fault = (table, calls) => (table === 'insurance_policies' && calls.includes('update') ? { message: 'boom' } : null);
    await click(byName(dialog(screen(), title), t('medicalRecordsModule.saveChanges'), 'button'));
    expect(h.toasts.error).toContain(t('medicalRecordsModule.couldNotSaveInsurance'));
    expect(hasDialog(screen(), title)).toBe(true);
    expect(db.table('insurance_policies')[0].plan_name).toBe('PPO');
    expect(has(screen(), 'PPO')).toBe(true);

    h.fault = null;
    await click(byName(dialog(screen(), title), t('medicalRecordsModule.saveChanges'), 'button'));
    expect(db.table('insurance_policies')[0].plan_name).toBe('HMO');
    expect(hasDialog(screen(), title)).toBe(false);
    // The card shows the saved plan without a reload.
    expect(has(screen(), 'HMO')).toBe(true);
    expect(has(screen(), 'PPO')).toBe(false);
  });

  it('CONTROL-712AD949D668 CONTROL-8012781C5831 the Take photo / Upload control uploads the picked card photo, shows Uploading while it goes, and reports a refused file', async () => {
    db.seed('insurance_policies', [policy()]);
    await click(allByName(screen(), t('a11y.edit'), 'button')[0]);
    const title = t('medicalRecords.editInsurance');
    const pickers = () => nodes(dialog(screen(), title)).filter((node) => node.type === 'label' && nodes(node.props.children as ReactNode).some((child) => child.type === 'input' && child.props.type === 'file'));
    expect(pickers()).toHaveLength(2);
    expect(text(pickers()[0])).toContain(t('medicalRecords.takePhotoOrUpload'));
    const input = (side: 0 | 1) => nodes(pickers()[side].props.children as ReactNode).find((node) => node.type === 'input')!;
    expect(input(0).props.accept).toBe('image/*');

    const target = { files: [{ name: 'front.jpg', size: 2048, type: 'image/jpeg' }], value: 'C:\\fakepath\\front.jpg' };
    (input(0).props.onChange as (event: unknown) => void)({ target });
    // The picked file is cleared so the same photo can be picked again.
    expect(target.value).toBe('');
    expect(text(pickers()[0])).toContain(t('medicalRecords.uploading'));
    await settle();

    expect(h.toasts.success).toContain(t('medicalRecordsModule.frontUploaded'));
    expect(text(pickers()[0])).toContain(t('medicalRecords.takePhotoOrUpload'));
    const stored = [...(h.storage.objects.get('documents') ?? [])];
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatch(new RegExp(`^${FAMILY}/insurance/.*front\\.jpg$`));

    (input(1).props.onChange as (event: unknown) => void)({ target: { files: [{ name: 'huge.jpg', size: 100 * 1024 * 1024, type: 'image/jpeg' }], value: '' } });
    await settle();
    expect(h.toasts.error).toContain('File is too large (25 MB limit).');

    await click(byName(dialog(screen(), title), t('medicalRecordsModule.saveChanges'), 'button'));
    expect(db.table('insurance_policies')[0]).toMatchObject({ front_image_path: stored[0], back_image_path: null });
  });
});

describe('doctors', () => {
  it('CONTROL-8B36C61BBEB0 the section\'s Add Doctor link opens a blank Add Doctor form', async () => {
    const links = classed(screen(), k('add'), 'text-brand-text');
    expect(links).toHaveLength(1);
    await click(links[0]);
    expect(field(dialog(screen(), k('add')), t('medicalRecords.name')).props.value).toBe('');
  });

  it('CONTROL-E71E037A381C the empty state\'s Add Doctor button opens the form', async () => {
    const tree = screen();
    expect(has(tree, k('noneYet'))).toBe(true);
    const cta = classed(tree, k('add'), 'btn-cta');
    expect(cta).toHaveLength(1);
    await click(cta[0]);
    expect(hasDialog(screen(), k('add'))).toBe(true);
  });

  it('CONTROL-393DBF32FB48 CONTROL-9D8C788706B5 a group\'s Info File opens that group\'s provider sheet, and its Close shuts it', async () => {
    db.seed('health_providers', [provider(), provider({ id: 'prov-fam', member_id: null, name: 'Dr. Family Wide', is_primary: false })]);
    const tree = screen();
    const infoFiles = allByName(tree, t('medicalRecords.infoFile'), 'button');
    expect(infoFiles).toHaveLength(2);
    // Whole family first, then each member.
    await click(infoFiles[1]);
    const sheet = screen();
    const closes = allByName(sheet, t('printSheet.close'), 'button');
    expect(closes).toHaveLength(1);
    const info = sheetText(sheet);
    expect(info).toContain('Dr. Sarah Patel');
    expect(info).toContain(CHILD.display_name);
    expect(info).not.toContain('Dr. Family Wide');

    await click(closes[0]);
    expect(printSheet(screen())).toBeNull();
  });

  it('CONTROL-56B44B5422B1 a doctor\'s phone number is a tel: link that dials it', () => {
    db.seed('health_providers', [provider()]);
    const link = byName(screen(), '555-0100', 'a');
    expect(link.props.href).toBe('tel:555-0100');
  });

  it('CONTROL-626A19ECCE39 a doctor\'s Edit pencil opens Edit Doctor filled from that doctor, and Save Changes updates it', async () => {
    db.seed('health_providers', [provider()]);
    await click(allByName(screen(), t('a11y.edit'), 'button')[0]);
    const form = () => dialog(screen(), k('edit'));
    expect(field(form(), t('medicalRecords.name')).props.value).toBe('Dr. Sarah Patel');
    expect(field(form(), t('medicalRecords.belongsTo')).props.value).toBe(CHILD.id);
    expect(checkbox(form(), k('primary')).input.props.checked).toBe(true);
    change(field(form(), t('medicalRecords.specialty')), 'Allergist');
    await click(byName(form(), t('medicalRecordsModule.saveChanges'), 'button'));
    expect(db.table('health_providers')).toHaveLength(1);
    expect(db.table('health_providers')[0]).toMatchObject({ id: 'prov-1', specialty: 'Allergist', name: 'Dr. Sarah Patel' });
    expect(h.toasts.success).toContain(k('saved'));
    // health_providers is not in the realtime publication: the row shows the saved specialty here.
    expect(hasDialog(screen(), k('edit'))).toBe(false);
    expect(has(screen(), 'Allergist')).toBe(true);
    expect(has(screen(), 'Pediatrician')).toBe(false);
  });

  it('CONTROL-2A3A6CE85432 a doctor\'s Delete asks first, deletes on yes, keeps on no, and reports a failed delete', async () => {
    db.seed('health_providers', [provider()]);
    h.confirmAnswer = false;
    await click(allByName(screen(), t('a11y.delete'), 'button')[0]);
    expect(db.table('health_providers')).toHaveLength(1);

    h.confirmAnswer = true;
    h.fault = (table, calls) => (table === 'health_providers' && calls.includes('delete') ? { message: 'boom' } : null);
    await click(allByName(screen(), t('a11y.delete'), 'button')[0]);
    expect(db.table('health_providers')).toHaveLength(1);
    expect(h.toasts.error).toContain(t('medicalRecordsModule.couldNotDelete'));
    expect(has(screen(), 'Dr. Sarah Patel')).toBe(true);

    h.fault = null;
    await click(allByName(screen(), t('a11y.delete'), 'button')[0]);
    expect(db.table('health_providers')).toEqual([]);
    expect(h.toasts.success).toContain(t('medicalRecordsModule.deleted'));
    // The deleted doctor leaves the page without a reload.
    expect(has(screen(), 'Dr. Sarah Patel')).toBe(false);
  });

  it('CONTROL-BD6857A7E44E the doctor dialog is titled Add Doctor and closes from its own close without saving', async () => {
    await click(classed(screen(), k('add'), 'text-brand-text')[0]);
    change(field(dialog(screen(), k('add')), t('medicalRecords.name')), 'Dr. Unsaved');
    (dialog(screen(), k('add')).props.onClose as () => void)();
    expect(hasDialog(screen(), k('add'))).toBe(false);
    expect(db.table('health_providers')).toEqual([]);
  });

  it('CONTROL-305499454DC4 CONTROL-F1D6D1E1F034 CONTROL-923CBB319F56 CONTROL-425FBEAA3ABC CONTROL-2CDC9BBFFF57 CONTROL-135561781119 CONTROL-5ADE96A62E99 CONTROL-CCBDF54C2151 CONTROL-1D31DCAFDC3A CONTROL-81EE8D63BD5E CONTROL-F067E7D98ED0 CONTROL-F92D54D6405E every doctor field typed in is what Add Doctor saves', async () => {
    await click(classed(screen(), k('add'), 'text-brand-text')[0]);
    const form = () => dialog(screen(), k('add'));
    const saveButton = () => nodes(form()).filter((node) => node.type === 'button').at(-1)!;
    expect(text(saveButton())).toBe(k('add'));
    // Save waits for a name.
    expect(saveButton().props.disabled).toBe(true);

    const entries: [string, string][] = [
      [t('medicalRecords.belongsTo'), CHILD.id],
      [t('medicalRecords.name'), 'Dr. Lee'],
      [t('medicalRecords.specialty'), 'Pediatrician'],
      [t('medicalRecords.practice'), 'Elm Pediatrics'],
      [t('medicalRecords.phone'), '555-0199'],
      ['Fax', '555-0198'],
      [t('medicalRecords.email'), 'office@elm.test'],
      [t('medicalRecords.address'), '1 Elm St'],
      [t('medicalRecords.notes'), 'Parking behind'],
    ];
    for (const [label, value] of entries) {
      change(field(form(), label), value);
      expect(field(form(), label).props.value).toBe(value);
    }
    const primary = checkbox(form(), k('primary'));
    expect(primary.label.type).toBe('label');
    expect(primary.input.props.checked).toBe(false);
    tick(primary.input, true);
    expect(checkbox(form(), k('primary')).input.props.checked).toBe(true);

    expect(saveButton().props.disabled).toBe(false);
    await click(saveButton());

    expect(h.toasts.success).toContain(k('saved'));
    expect(hasDialog(screen(), k('add'))).toBe(false);
    expect(db.table('health_providers')).toHaveLength(1);
    expect(db.table('health_providers')[0]).toMatchObject({
      family_id: FAMILY, kind: 'medical', created_by: PARENT.user_id, member_id: CHILD.id, name: 'Dr. Lee', specialty: 'Pediatrician',
      practice_name: 'Elm Pediatrics', phone: '555-0199', fax: '555-0198', email: 'office@elm.test', address: '1 Elm St',
      notes: 'Parking behind', is_primary: true,
    });
    // The new doctor is on the page without a reload.
    expect(has(screen(), 'Dr. Lee')).toBe(true);
    expect(has(screen(), 'Elm Pediatrics')).toBe(true);
  });

  it('CONTROL-F92D54D6405E a failed Add Doctor keeps the form open and says it could not save', async () => {
    await click(classed(screen(), k('add'), 'text-brand-text')[0]);
    change(field(dialog(screen(), k('add')), t('medicalRecords.name')), 'Dr. Lee');
    h.fault = (table, calls) => (table === 'health_providers' && calls.includes('insert') ? { message: 'boom' } : null);
    const save = nodes(dialog(screen(), k('add'))).filter((node) => node.type === 'button').at(-1)!;
    await click(save);
    expect(h.toasts.error).toContain(k('couldNotSave'));
    expect(h.toasts.success).toHaveLength(0);
    expect(hasDialog(screen(), k('add'))).toBe(true);
    expect(db.table('health_providers')).toEqual([]);
  });
});

describe('health profiles', () => {
  it('CONTROL-CF87F7843175 a member\'s Edit pencil opens the health profile form for that member, filled from their profile', async () => {
    db.seed('medical_profiles', [{ id: 'mp-child', family_id: FAMILY, member_id: CHILD.id, blood_type: 'A-', allergies: 'Peanuts' }]);
    const pencils = allByName(screen(), t('a11y.edit'), 'button');
    expect(pencils).toHaveLength(2);
    await click(pencils[1]);
    const form = dialog(screen(), t('medicalRecords.healthProfile'));
    expect(field(form, t('medicalRecords.bloodType')).props.value).toBe('A-');
    expect(field(form, t('medicalRecords.allergies')).props.value).toBe('Peanuts');
  });

  it('CONTROL-F2DFF0BEAF67 the health profile dialog closes from its own close without saving', async () => {
    await click(allByName(screen(), t('a11y.edit'), 'button')[1]);
    change(field(dialog(screen(), t('medicalRecords.healthProfile')), t('medicalRecords.bloodType')), 'B+');
    (dialog(screen(), t('medicalRecords.healthProfile')).props.onClose as () => void)();
    expect(hasDialog(screen(), t('medicalRecords.healthProfile'))).toBe(false);
    expect(db.table('medical_profiles')).toEqual([]);
  });

  it('CONTROL-02F605DD90FA CONTROL-1F4905B7D9DB CONTROL-7E2B02BACC9A CONTROL-15192B170454 CONTROL-5F20BB7AA8FF CONTROL-3E076D2FE74F CONTROL-BE573F83A6CB CONTROL-293D7B49E566 CONTROL-DFA2C96922E5 CONTROL-F2EE818130BE CONTROL-09CC791D2CA4 CONTROL-DD150F902435 CONTROL-0DA96258852A CONTROL-B72E1EC9A0E2 every health profile field typed in is what Save Profile saves for that member', async () => {
    kind = 'dental';
    await click(allByName(screen(), t('a11y.edit'), 'button')[1]);
    const form = () => dialog(screen(), t('medicalRecords.healthProfile'));
    const entries: [string, string, string][] = [
      ['medicalRecords.bloodType', 'O-', 'blood_type'],
      ['medicalRecords.primaryPhysician', 'Dr. Patel', 'primary_physician'],
      ['medicalRecords.allergies', 'Penicillin', 'allergies'],
      ['medicalRecords.conditions', 'Asthma', 'conditions'],
      ['medicalRecords.currentMedications', 'Albuterol', 'current_medications'],
      ['medicalRecords.immunizations', 'Flu 2026', 'immunizations'],
      ['medicalRecords.dentalNotes', 'Braces', 'dental_notes'],
      ['medicalRecords.preferredPharmacy', 'CVS Main', 'preferred_pharmacy'],
      ['medicalRecords.pharmacyPhone', '555-2222', 'pharmacy_phone'],
      ['medicalRecords.emergencyContact', 'Gran', 'emergency_contact_name'],
      ['medicalRecords.relationship', 'Grandmother', 'emergency_contact_relation'],
      ['medicalRecords.theirPhone', '555-8765', 'emergency_contact_phone'],
      ['medicalRecords.otherNotes', 'Shy with needles', 'notes'],
    ];
    for (const [label, value] of entries) {
      change(field(form(), t(label)), value);
      expect(field(form(), t(label)).props.value).toBe(value);
    }
    const save = byName(form(), t('medicalRecords.saveProfile'), 'button');
    expect(save.props.disabled).toBe(false);
    await click(save);

    expect(h.toasts.success).toContain(t('medicalRecordsModule.profileSaved'));
    expect(hasDialog(screen(), t('medicalRecords.healthProfile'))).toBe(false);
    expect(db.table('medical_profiles')).toHaveLength(1);
    expect(db.table('medical_profiles')[0]).toMatchObject({
      family_id: FAMILY, member_id: CHILD.id, updated_by: PARENT.user_id,
      ...Object.fromEntries(entries.map(([, value, column]) => [column, value])),
    });
    // medical_profiles is not in the realtime publication: the member's card shows the save here.
    const after = screen();
    for (const shown of ['O-', 'Penicillin', 'Asthma', 'Braces']) expect(has(after, shown), shown).toBe(true);
  });

  it('CONTROL-B72E1EC9A0E2 a failed Save Profile keeps the form open and says it could not save', async () => {
    await click(allByName(screen(), t('a11y.edit'), 'button')[1]);
    change(field(dialog(screen(), t('medicalRecords.healthProfile')), t('medicalRecords.allergies')), 'Peanuts');
    h.fault = (table, calls) => (table === 'medical_profiles' && calls.includes('upsert') ? { message: 'boom' } : null);
    await click(byName(dialog(screen(), t('medicalRecords.healthProfile')), t('medicalRecords.saveProfile'), 'button'));
    expect(h.toasts.error).toContain(t('medicalRecordsModule.couldNotSaveProfile'));
    expect(hasDialog(screen(), t('medicalRecords.healthProfile'))).toBe(true);
    expect(db.table('medical_profiles')).toEqual([]);
    expect(h.refreshes).toEqual([]);
  });

  it('the dental notes field appears only on the dental page', async () => {
    await click(allByName(screen(), t('a11y.edit'), 'button')[1]);
    expect(() => field(dialog(screen(), t('medicalRecords.healthProfile')), t('medicalRecords.dentalNotes'))).toThrow();
  });
});
