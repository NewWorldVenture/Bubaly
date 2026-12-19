// components/social/posts-list.tsx — the social pipeline's post table
// (PostsList) and the All / Scheduled / Published / Failed strip above it
// (PostTabs). Both are server components with no writes: the controls are
// links, so what a user's click does is the link's destination, and the tests
// read the real rendered links for it.
//
// The real PostsList and PostTabs, rendered with tests/helpers/module-harness.tsx
// after awaiting the async server component (the harness renders synchronously).
import { existsSync, readFileSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Tables } from '@/lib/database.types';
import { byName, nodes, render, text, type Node } from './helpers/module-harness';
import { createModuleState } from './helpers/module-state';
import { resetHookSlots } from './helpers/hook-slots';

const EN_US = JSON.parse(readFileSync('lib/i18n/messages/en-US.json', 'utf8')) as Record<string, string>;

vi.mock('@/lib/i18n/server', () => ({ getTranslations: async () => (key: string) => EN_US[key] ?? key }));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { PostsList, PostTabs } = await import('@/components/social/posts-list');

const h = createModuleState();

function post(over: Partial<Tables<'social_posts'>>): Tables<'social_posts'> {
  return {
    id: 'post-x',
    title: null,
    body: '',
    kind: 'post',
    status: 'draft',
    scheduled_for: null,
    updated_at: '2026-12-01T10:00:00Z',
    ...over,
  } as unknown as Tables<'social_posts'>;
}

const LONG_BODY = 'Our summer trip to the coast was the best week of the year, and here is why we will go back.';
const POSTS = [
  post({ id: 'post-titled', title: 'Spring recital recap', body: 'ignored when a title exists', status: 'published' }),
  post({ id: 'post-untitled', title: null, body: LONG_BODY, status: 'scheduled', scheduled_for: '2026-12-24T18:00:00Z' }),
];

async function list(props: { posts: Tables<'social_posts'>[]; linkToDetail?: boolean; emptyLabel?: string }): Promise<ReactNode> {
  return render(h.hooks, (await PostsList(props)) as React.ReactElement);
}

function tabs(active: string): ReactNode {
  return render(h.hooks, createElement(PostTabs, { active }));
}

const anchors = (tree: ReactNode): Node[] => nodes(tree).filter((n) => n.type === 'a');
const route = (href: string) => `app/(app)${href}/page.tsx`;

beforeEach(() => { resetHookSlots(h.hooks); });

describe('the social posts list', () => {
  it('CONTROL-AE10930C7CDC each post title is a link that opens that post\'s detail page, named by its title or the start of its body', async () => {
    const tree = await list({ posts: POSTS });
    const links = anchors(tree);
    expect(links).toHaveLength(2);

    const titled = byName(tree, 'Spring recital recap', 'a');
    expect(titled.props.href).toBe('/dashboard/social/posts/post-titled');

    // A post without a title is named by its first 60 characters, not its whole body.
    const untitled = byName(tree, LONG_BODY.slice(0, 60).trim(), 'a');
    expect(text(untitled)).toBe(LONG_BODY.slice(0, 60));
    expect(untitled.props.href).toBe('/dashboard/social/posts/post-untitled');
    expect(untitled).not.toBe(titled);

    // The destination is a real route: the post detail page.
    expect(existsSync('app/(app)/dashboard/social/posts/[id]/page.tsx')).toBe(true);

    // The rest of the row: kind, status words and the table's translated headers.
    const words = text(tree);
    expect(words).toContain(EN_US['postsList.post']);
    expect(words).toContain(EN_US['postsList.status']);
    expect(words).toContain('published');
    expect(words).toContain('scheduled');
  });

  it('CONTROL-AE10930C7CDC a viewer who cannot open a post\'s detail sees its title without a link', async () => {
    const tree = await list({ posts: POSTS, linkToDetail: false });
    expect(anchors(tree)).toHaveLength(0);
    expect(text(tree)).toContain('Spring recital recap');
    expect(text(tree)).toContain(LONG_BODY.slice(0, 60));
  });

  it('an empty list shows the empty state the page asked for and no links', async () => {
    const tree = await list({ posts: [], emptyLabel: 'Nothing scheduled' });
    expect(anchors(tree)).toHaveLength(0);
    expect(text(tree)).toContain('Nothing scheduled');
    expect(text(tree)).toContain(EN_US['postsList.createContentInTheStudio']);
  });
});

describe('the post state tabs', () => {
  const TABS = [
    ['All', '/dashboard/social/posts'],
    ['Scheduled', '/dashboard/social/scheduled'],
    ['Published', '/dashboard/social/published'],
    ['Failed', '/dashboard/social/failed'],
  ] as const;

  it('CONTROL-74ADC5EA0AC0 each tab is a named link to its own post-state page, and only the current page\'s tab is highlighted', () => {
    const onScheduled = tabs('/dashboard/social/scheduled');
    const links = anchors(onScheduled);
    expect(links.map((a) => [text(a), a.props.href])).toEqual(TABS.map(([name, href]) => [name, href]));
    for (const [name, href] of TABS) {
      expect(byName(onScheduled, name, 'a').props.href).toBe(href);
      expect(existsSync(route(href))).toBe(true);
    }

    const highlighted = (tree: ReactNode) =>
      anchors(tree).filter((a) => String(a.props.className).includes('bg-elevated text-fg')).map((a) => text(a));
    expect(highlighted(onScheduled)).toEqual(['Scheduled']);

    // Moving to another tab moves the highlight with it.
    const onFailed = tabs('/dashboard/social/failed');
    expect(highlighted(onFailed)).toEqual(['Failed']);
    expect(String(byName(onFailed, 'Scheduled', 'a').props.className)).toContain('text-muted');
  });
});
