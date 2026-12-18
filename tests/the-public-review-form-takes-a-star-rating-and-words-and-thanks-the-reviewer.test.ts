// app/reviews/new/review-form.tsx — the public "leave a review" form a
// customer reaches from a review request. Five star buttons choose the rating
// (hovering previews it, leaving the row clears the preview), four optional
// text fields carry the words, and the Submit review button sends them to
// submitReviewAction. On success the form is replaced by a thank-you; a high
// rating also offers the configured public review sites as links.
//
// The real ReviewForm, rendered with tests/helpers/module-harness.tsx. Only the
// server action is mocked. `useTransition` is modelled as React 19 runs it: the
// flag is true while the async callback runs, and a callback that THROWS is
// handed to the nearest error boundary (recorded here in `boundary`), which
// replaces the form.
import { createElement } from 'react';
import { CheckCircle2, ExternalLink, Loader2, Star } from 'lucide-react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const boundary = vi.hoisted(() => ({ errors: [] as unknown[] }));
const action = vi.hoisted(() => ({ submitReviewAction: vi.fn() }));

vi.mock('react', async (original) => {
  const base = (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks) as Record<string, unknown>;
  const useState = base.useState as <T>(initial: T) => [T, (value: T) => void];
  return {
    ...base,
    useTransition: () => {
      const [pending, setPending] = useState(false);
      const start = (run: () => unknown) => {
        setPending(true);
        void Promise.resolve()
          .then(run)
          .then(() => setPending(false), (error: unknown) => { boundary.errors.push(error); setPending(false); });
      };
      return [pending, start];
    },
  };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/app/reviews/new/actions', () => action);

const { ReviewForm } = await import('@/app/reviews/new/review-form');
type FormProps = Parameters<typeof ReviewForm>[0];

const PROPS: FormProps = {
  headline: 'How did we do?',
  message: 'Tell us in a minute.',
  minPublicRating: 4,
  thankYouHigh: 'Thank you, glad you liked it!',
  thankYouLow: 'Thank you, we will do better.',
  publicLinks: [
    { label: 'Review us on Google', url: 'https://g.example/review' },
    { label: 'Review us on Trustpilot', url: 'https://tp.example/bubaly' },
  ],
};

// The page's props stay the same across re-renders, as they would on screen.
let mounted: FormProps = PROPS;
const mount = (props: Partial<FormProps> = {}) => { mounted = { ...PROPS, ...props }; return view(); };
const view = () => render(h.hooks, createElement(ReviewForm, mounted));

function field(tree: ReturnType<typeof view>, placeholder: string): Node {
  const found = nodes(tree).filter((node) => node.props.placeholder === placeholder);
  expect(found).toHaveLength(1);
  return found[0];
}
const type = (node: Node, value: string) => (node.props.onChange as (e: unknown) => void)({ target: { value } });
const submitButton = (tree: ReturnType<typeof view>) => byName(tree, /Submit review$/, 'button');
const filled = (tree: ReturnType<typeof view>) =>
  nodes(tree).filter((node) => node.type === Star).map((node) => String(node.props.className).includes('fill-amber-400'));

beforeEach(() => {
  resetHookSlots(h.hooks);
  mounted = PROPS;
  boundary.errors = [];
  action.submitReviewAction.mockReset().mockResolvedValue({ ok: true });
});

describe('the public review form', () => {
  it('CONTROL-2D4C5E3C5811 each star button is named for its rating and clicking one sets that rating', async () => {
    let tree = view();
    expect(text(tree)).toContain('How did we do?');
    expect(filled(tree)).toEqual([false, false, false, false, false]);
    const names = nodes(tree).filter((n) => n.type === 'button' && n.props.type === 'button').map((n) => n.props['aria-label']);
    expect(names).toEqual(['1 star', '2 stars', '3 stars', '4 stars', '5 stars']);

    await click(byName(tree, '3 stars', 'button'));
    tree = view();
    expect(filled(tree)).toEqual([true, true, true, false, false]);

    await click(byName(tree, '2 stars', 'button'));
    tree = view();
    expect(filled(tree)).toEqual([true, true, false, false, false]);

    await click(submitButton(tree));
    expect(action.submitReviewAction).toHaveBeenCalledWith(expect.objectContaining({ rating: 2 }));
  });

  it('CONTROL-A5B6AC63B28E hovering a star previews that rating and leaving the star row restores the chosen one', async () => {
    let tree = view();
    await click(byName(tree, '1 star', 'button'));
    tree = view();
    (byName(tree, '4 stars', 'button').props.onMouseEnter as () => void)();
    tree = view();
    expect(filled(tree)).toEqual([true, true, true, true, false]);

    const row = nodes(tree).find((node) => node.type === 'div' && typeof node.props.onMouseLeave === 'function');
    expect(row).toBeDefined();
    expect(nodes(row!).filter((n) => n.type === 'button')).toHaveLength(5);
    (row!.props.onMouseLeave as () => void)();
    tree = view();
    expect(filled(tree)).toEqual([true, false, false, false, false]);
  });

  it('CONTROL-FB429FF6B6D5 CONTROL-33C5FF106D14 CONTROL-5F18B3473555 CONTROL-E49FEF63BA47 the title, experience, name and email fields carry what was typed to the action', async () => {
    let tree = view();
    const title = field(tree, 'Title (optional)');
    expect(title.type).toBe('input');
    const body = field(tree, 'Tell us about your experience…');
    expect(body.type).toBe('textarea');
    const name = field(tree, 'Your name (optional)');
    expect(name.type).toBe('input');
    const email = field(tree, 'Email (optional)');
    expect(email.type).toBe('input');
    expect(email.props.type).toBe('email');
    for (const node of [title, body, name, email]) expect(node.props.value).toBe('');

    type(title, 'Lovely planner');
    type(body, 'The shared calendar saved our week.');
    type(name, 'Grace H.');
    type(email, 'grace@example.org');
    await click(byName(view(), '5 stars', 'button'));
    tree = view();
    expect(field(tree, 'Title (optional)').props.value).toBe('Lovely planner');
    expect(field(tree, 'Tell us about your experience…').props.value).toBe('The shared calendar saved our week.');
    expect(field(tree, 'Your name (optional)').props.value).toBe('Grace H.');
    expect(field(tree, 'Email (optional)').props.value).toBe('grace@example.org');

    await click(submitButton(tree));
    expect(action.submitReviewAction).toHaveBeenCalledTimes(1);
    expect(action.submitReviewAction).toHaveBeenCalledWith({
      rating: 5, title: 'Lovely planner', body: 'The shared calendar saved our week.',
      name: 'Grace H.', email: 'grace@example.org', website: '',
    });
  });

  it('CONTROL-D667F2FD7B12 Submit review refuses a missing rating, shows a refusal, is disabled while sending, and thanks the reviewer', async () => {
    let tree = view();
    const button = submitButton(tree);
    expect(button.type).toBe('button');
    // A standalone button (no form around it): it acts through its own onClick.
    expect(nodes(tree).filter((n) => n.type === 'form')).toHaveLength(0);
    expect(button.props.disabled).toBe(false);

    // No rating chosen: nothing is sent and the reviewer is told why.
    await click(button);
    tree = view();
    expect(action.submitReviewAction).not.toHaveBeenCalled();
    expect(text(tree)).toContain('Please choose a star rating.');

    // The server refuses: its sentence is shown and the form stays.
    action.submitReviewAction.mockResolvedValueOnce({ ok: false, error: 'Too many review attempts.' });
    await click(byName(tree, '3 stars', 'button'));
    await click(submitButton(view()));
    tree = view();
    expect(text(tree)).not.toContain('Please choose a star rating.');
    expect(text(tree)).toContain('Too many review attempts.');
    expect(text(tree)).not.toContain(PROPS.thankYouLow);

    // A refusal without its own sentence falls back to a generic one.
    action.submitReviewAction.mockResolvedValueOnce({ ok: false });
    await click(submitButton(tree));
    tree = view();
    expect(text(tree)).toContain('Something went wrong.');

    // While sending: the button is disabled and shows the spinner.
    let answer: (value: { ok: boolean }) => void = () => {};
    action.submitReviewAction.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    await click(submitButton(tree));
    tree = view();
    expect(submitButton(tree).props.disabled).toBe(true);
    expect(nodes(submitButton(tree)).some((n) => n.type === Loader2)).toBe(true);
    expect(text(tree)).not.toContain('Something went wrong.');

    answer({ ok: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    tree = view();
    // Rating 3 is under the public threshold of 4: thanks, and no review-site links.
    expect(text(tree)).toContain(PROPS.thankYouLow);
    expect(text(tree)).not.toContain(PROPS.thankYouHigh);
    expect(nodes(tree).some((n) => n.type === CheckCircle2)).toBe(true);
    expect(nodes(tree).filter((n) => n.type === 'a')).toHaveLength(0);
    expect(nodes(tree).filter((n) => n.type === 'button')).toHaveLength(0);
    expect(boundary.errors).toEqual([]);
  });

  it('CONTROL-04F6C5653A61 after a high rating each public review site is a named link that opens in a new tab, and an unsafe link is not followed', async () => {
    let tree = mount({
      publicLinks: [...PROPS.publicLinks, { label: 'Review us on the App Store', url: 'javascript:alert(1)' }],
    });
    await click(byName(tree, '4 stars', 'button'));
    await click(submitButton(view()));
    tree = view();
    expect(text(tree)).toContain(PROPS.thankYouHigh);
    expect(text(tree)).not.toContain(PROPS.thankYouLow);

    const links = nodes(tree).filter((n) => n.type === 'a');
    expect(links).toHaveLength(3);
    const google = byName(tree, 'Review us on Google', 'a');
    expect(google.props.href).toBe('https://g.example/review');
    expect(google.props.target).toBe('_blank');
    expect(google.props.rel).toBe('noreferrer');
    expect(byName(tree, 'Review us on Trustpilot', 'a').props.href).toBe('https://tp.example/bubaly');
    expect(byName(tree, 'Review us on the App Store', 'a').props.href).toBeUndefined();
    // The icon inside each link is decorative: the link is named by its sentence.
    expect(nodes(google).some((n) => n.type === ExternalLink)).toBe(true);
  });

  it('a high rating with no public sites configured thanks the reviewer without links', async () => {
    let tree = mount({ publicLinks: [] });
    await click(byName(tree, '5 stars', 'button'));
    await click(submitButton(view()));
    tree = view();
    expect(text(tree)).toContain(PROPS.thankYouHigh);
    expect(nodes(tree).filter((n) => n.type === 'a')).toHaveLength(0);
  });

  it('Submit review that cannot reach the server says so on the form and lets the reviewer try again', async () => {
    action.submitReviewAction.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    let tree = view();
    type(field(tree, 'Title (optional)'), 'Kept title');
    await click(byName(view(), '4 stars', 'button'));
    await click(submitButton(view()));
    tree = view();
    // React 19 hands a thrown transition to the error boundary, which would
    // replace the form and lose what was typed. It must stay on the form.
    expect(boundary.errors).toEqual([]);
    expect(text(tree)).toContain('Something went wrong.');
    expect(submitButton(tree).props.disabled).toBe(false);
    expect(field(tree, 'Title (optional)').props.value).toBe('Kept title');

    await click(submitButton(tree));
    tree = view();
    expect(action.submitReviewAction).toHaveBeenCalledTimes(2);
    expect(text(tree)).toContain(PROPS.thankYouHigh);
  });
});
