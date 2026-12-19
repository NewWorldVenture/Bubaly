// components/marketplace/report-button.tsx — the "Report" control on a
// marketplace listing's page (app/(app)/marketplace/item/[id]/page.tsx, shown to
// a non-owner who may act). Pressing it opens an inline panel: a radio group of
// reasons (Prohibited item is pre-picked), an optional details box, "Submit
// report" and "Cancel". Submitting calls reportListingAction with the listing,
// the picked reason and the typed details; a refusal toasts the server's reason
// and keeps the panel; success closes it, toasts, and leaves "Reported — thank
// you" in its place.
//
// The REAL ReportButton, rendered with tests/helpers/module-harness.tsx. Only
// module boundaries are replaced: the server action, the toast, the locale
// provider (the real en-US catalogue) and React's hooks (slots).
//
// No field here sits in a <form> or carries a FormData name the component
// reads: each is a controlled element whose value lives in component state, so
// each is found on screen, changed through its own onChange, and the action's
// arguments prove the value went through it.
import { createElement, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { REPORT_REASONS } from '@/lib/marketplace/reports';
import { byName, change, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const x = vi.hoisted(() => ({
  /** What escaped a transition: in the browser, the route error page. */
  escaped: [] as unknown[],
}));

// `useTransition` as React runs an async action: pending until the action's
// promise settles. The shared harness's version is never pending, and Submit
// report is disabled (with a spinner) while `pending`.
vi.mock('react', async (original) => {
  const react = (await import('./helpers/hook-slots')).withHookSlots(await original<typeof import('react')>(), h.hooks);
  return {
    ...react,
    useTransition: () => {
      const [running, setRunning] = react.useState(0);
      return [running > 0, (action: () => unknown) => {
        setRunning((n: number) => n + 1);
        void (async () => action())().catch((cause: unknown) => { x.escaped.push(cause); }).finally(() => setRunning((n: number) => n - 1));
      }];
    },
  };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
const action = vi.hoisted(() => ({ report: vi.fn() }));
vi.mock('@/app/(app)/marketplace/report/actions', () => ({
  reportListingAction: (...args: unknown[]) => action.report(...args),
}));

const { ReportButton } = await import('@/components/marketplace/report-button');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const LISTING = 'listing-42';
const screen = () => render(h.hooks, createElement(ReportButton, { listingId: LISTING }));

const reportButton = (tree: ReactNode) => byName(tree, t('reportButton.report'), 'button');
const submitButton = (tree: ReactNode) => byName(tree, t('reportButton.submitReport'), 'button');
const cancelButton = (tree: ReactNode) => byName(tree, t('reportButton.cancel'), 'button');
const buttons = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button');
const detailsBox = (tree: ReactNode): Node => {
  const boxes = nodes(tree).filter((node) => node.type === 'textarea');
  expect(boxes).toHaveLength(1);
  return boxes[0];
};
const radioGroup = (tree: ReactNode): Node => {
  const group = nodes(tree).find((node) => node.props.role === 'radiogroup');
  if (!group) throw new Error('no radio group');
  return group;
};
/** The reason's <label> the user reads, found by its visible title. */
const reasonLabel = (tree: ReactNode, title: string): Node => {
  const found = nodes(radioGroup(tree).props.children as ReactNode)
    .filter((node) => node.type === 'label' && text(node).includes(title));
  expect(found).toHaveLength(1);
  return found[0];
};
/** The radio inside that label: clicking the label's text picks it. */
const radioIn = (label: Node): Node => {
  const radios = nodes(label.props.children as ReactNode).filter((node) => node.type === 'input');
  expect(radios).toHaveLength(1);
  return radios[0];
};
const pick = (tree: ReactNode, title: string) => {
  const radio = radioIn(reasonLabel(tree, title));
  (radio.props.onChange as () => void)();
};

async function openPanel(): Promise<ReactNode> {
  await click(reportButton(screen()));
  return screen();
}

const label = (value: string) => REPORT_REASONS.find((r) => r.value === value)!.label;

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.success.length = 0;
  h.toasts.error.length = 0;
  x.escaped = [];
  action.report.mockReset().mockImplementation(async () => ({ ok: true }));
});

describe('the marketplace listing report button', () => {
  it('CONTROL-F21A13D20AA1 the Report button opens the report panel with its reasons, details box and actions', async () => {
    let tree = screen();
    // Closed: one named button, nothing else to act on.
    expect(buttons(tree)).toHaveLength(1);
    const report = reportButton(tree);
    expect(text(report).trim()).toBe(t('reportButton.report'));
    expect(t('reportButton.report')).toBe('Report');
    expect(nodes(tree).some((node) => node.props.role === 'radiogroup')).toBe(false);

    await click(report);
    tree = screen();

    expect(text(tree)).toContain(t('reportButton.reportThisListing'));
    expect(radioGroup(tree).props['aria-label']).toBe(t('reportButton.reason'));
    expect(detailsBox(tree).props.value).toBe('');
    expect(buttons(tree).map((b) => text(b).trim())).toEqual([t('reportButton.submitReport'), t('reportButton.cancel')]);
    expect(nodes(tree).some((node) => node.type === 'button' && text(node).trim() === t('reportButton.report'))).toBe(false);
    expect(action.report).not.toHaveBeenCalled();
  });

  it('CONTROL-9605561B2287 each reason label shows its title and hint and marks the picked reason', async () => {
    let tree: ReactNode = await openPanel();
    const labels = nodes(radioGroup(tree).props.children as ReactNode).filter((node) => node.type === 'label');
    expect(REPORT_REASONS).toHaveLength(7);
    expect(labels).toHaveLength(REPORT_REASONS.length);
    REPORT_REASONS.forEach((r, i) => {
      expect(text(labels[i])).toContain(r.label);
      expect(text(labels[i])).toContain(r.hint);
    });
    // Prohibited item is picked when the panel opens, and its label is highlighted.
    expect(reasonLabel(tree, label('prohibited')).props.className).toContain('border-brand');
    expect(reasonLabel(tree, label('offensive')).props.className).not.toContain('border-brand');

    pick(tree, label('offensive'));
    tree = screen();

    expect(reasonLabel(tree, label('offensive')).props.className).toContain('border-brand');
    expect(reasonLabel(tree, label('prohibited')).props.className).not.toContain('border-brand');
  });

  it('CONTROL-6185F5CACD04 picking a reason radio checks it alone and files the report with that reason', async () => {
    let tree: ReactNode = await openPanel();
    const scam = radioIn(reasonLabel(tree, label('scam')));
    expect(scam.props.type).toBe('radio');
    expect(scam.props.name).toBe('report-reason');
    expect(scam.props.value).toBe('scam');
    expect(scam.props.checked).toBe(false);
    expect(radioIn(reasonLabel(tree, label('prohibited'))).props.checked).toBe(true);

    (scam.props.onChange as () => void)();
    tree = screen();

    const checked = nodes(radioGroup(tree).props.children as ReactNode)
      .filter((node) => node.type === 'input' && node.props.checked === true);
    expect(checked.map((node) => node.props.value)).toEqual(['scam']);

    await click(submitButton(tree));
    expect(action.report).toHaveBeenCalledTimes(1);
    expect(action.report).toHaveBeenCalledWith({ listingId: LISTING, reason: 'scam', details: '' });
  });

  it('CONTROL-A55C2F1441C5 the details box sends what the member types, capped at 1000 characters', async () => {
    let tree: ReactNode = await openPanel();
    const box = detailsBox(tree);
    expect(box.props.placeholder).toBe(t('reportButton.anythingElseWeShouldKnowOptional'));
    expect(box.props.maxLength).toBe(1000);
    expect(box.props.value).toBe('');

    change(box, 'Seller asked me to pay outside the app.');
    tree = screen();
    expect(detailsBox(tree).props.value).toBe('Seller asked me to pay outside the app.');

    pick(tree, label('spam'));
    tree = screen();
    await click(submitButton(tree));
    expect(action.report).toHaveBeenCalledWith({ listingId: LISTING, reason: 'spam', details: 'Seller asked me to pay outside the app.' });
  });

  it('CONTROL-165E8225C517 Submit report files the report, closes the panel, thanks the member and toasts', async () => {
    let tree: ReactNode = await openPanel();
    const submit = submitButton(tree);
    // It is a plain action button, not inside any form, and enabled at rest.
    expect(nodes(tree).some((node) => node.type === 'form')).toBe(false);
    expect(submit.props.disabled).toBe(false);
    pick(tree, label('duplicate'));
    tree = screen();
    change(detailsBox(tree), 'Same crib posted three times.');
    tree = screen();

    await click(submitButton(tree));

    expect(action.report).toHaveBeenCalledWith({ listingId: LISTING, reason: 'duplicate', details: 'Same crib posted three times.' });
    expect(h.toasts.success).toEqual([t('reportButton.reportSentToOurSafety')]);
    expect(h.toasts.error).toEqual([]);
    tree = screen();
    expect(text(tree)).toContain(t('reportButton.reportedThankYou'));
    expect(buttons(tree)).toHaveLength(0);
    expect(x.escaped).toEqual([]);
  });

  it('CONTROL-165E8225C517 Submit report is disabled with a spinner while the report is being filed', async () => {
    let finish: (value: { ok: true }) => void = () => {};
    action.report.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    let tree: ReactNode = await openPanel();
    expect(nodes(submitButton(tree).props.children as ReactNode).some((node) => node.type === Loader2)).toBe(false);

    await click(submitButton(tree));
    tree = screen();
    const busy = submitButton(tree);
    expect(busy.props.disabled).toBe(true);
    expect(nodes(busy.props.children as ReactNode).some((node) => node.type === Loader2)).toBe(true);

    finish({ ok: true });
    await settle();
    expect(text(screen())).toContain(t('reportButton.reportedThankYou'));
  });

  it('CONTROL-165E8225C517 a refused report shows the server reason and keeps the panel with what was picked and typed', async () => {
    const reason = t('actions.youVeAlreadyReportedThis');
    action.report.mockImplementation(async () => ({ ok: false, error: reason }));
    let tree: ReactNode = await openPanel();
    pick(tree, label('other'));
    tree = screen();
    change(detailsBox(tree), 'Photos are from a catalogue.');
    tree = screen();

    await click(submitButton(tree));

    expect(h.toasts.error).toEqual([reason]);
    expect(h.toasts.success).toEqual([]);
    tree = screen();
    expect(text(tree)).not.toContain(t('reportButton.reportedThankYou'));
    expect(radioIn(reasonLabel(tree, label('other'))).props.checked).toBe(true);
    expect(detailsBox(tree).props.value).toBe('Photos are from a catalogue.');
    expect(submitButton(tree).props.disabled).toBe(false);
  });

  it('CONTROL-165E8225C517 a report whose action throws is reported and keeps the panel with what was picked and typed', async () => {
    action.report.mockImplementation(async () => { throw new Error('Failed to fetch'); });
    let tree: ReactNode = await openPanel();
    pick(tree, label('offensive'));
    tree = screen();
    change(detailsBox(tree), 'Hateful text in the description.');
    tree = screen();

    await click(submitButton(tree));

    expect(action.report).toHaveBeenCalledWith({ listingId: LISTING, reason: 'offensive', details: 'Hateful text in the description.' });
    expect(x.escaped).toEqual([]);
    expect(h.toasts.error).toEqual(['Failed to fetch']);
    expect(h.toasts.success).toEqual([]);
    tree = screen();
    expect(text(tree)).not.toContain(t('reportButton.reportedThankYou'));
    expect(radioIn(reasonLabel(tree, label('offensive'))).props.checked).toBe(true);
    expect(detailsBox(tree).props.value).toBe('Hateful text in the description.');
    expect(submitButton(tree).props.disabled).toBe(false);
  });

  it('CONTROL-165E8225C517 a report that throws without a message falls back to the translated generic error', async () => {
    action.report.mockImplementation(async () => { throw new Error(''); });
    const tree: ReactNode = await openPanel();

    await click(submitButton(tree));

    expect(x.escaped).toEqual([]);
    expect(h.toasts.error).toEqual([t('globalError.somethingWentWrong')]);
    expect(t('globalError.somethingWentWrong')).not.toBe('globalError.somethingWentWrong');
    expect(text(screen())).toContain(t('reportButton.reportThisListing'));
  });

  it('CONTROL-2E2ADC2D825C Cancel closes the panel without filing anything and Report reopens it', async () => {
    let tree: ReactNode = await openPanel();
    const cancel = cancelButton(tree);
    expect(text(cancel).trim()).toBe('Cancel');

    await click(cancel);
    tree = screen();

    expect(action.report).not.toHaveBeenCalled();
    expect(nodes(tree).some((node) => node.props.role === 'radiogroup')).toBe(false);
    expect(buttons(tree)).toHaveLength(1);
    expect(text(reportButton(tree)).trim()).toBe(t('reportButton.report'));
    expect(h.toasts.success).toEqual([]);
    expect(h.toasts.error).toEqual([]);

    await click(reportButton(tree));
    expect(text(screen())).toContain(t('reportButton.reportThisListing'));
  });
});
