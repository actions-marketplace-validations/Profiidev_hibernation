import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import Page from '#routes/+page.svelte';

const path = (name: string, accessed: number) => ({
  accessed,
  cache_name: 'main',
  cache_uuid: 'cache-main',
  created_at: new Date('2026-01-01T00:00:00Z'),
  last_accessed_at: new Date('2026-01-02T00:00:00Z'),
  size: 2048,
  store_path: `/nix/store/${'a'.repeat(32)}-${name}`
});

const data = (caches: unknown, tokens: unknown, overview: unknown) =>
  ({
    caches: Promise.resolve(caches),
    overview: Promise.resolve(overview),
    tokens: Promise.resolve(tokens)
  }) as never;

describe('overview page', () => {
  it('renders the Overview label while loading', () => {
    render(Page, {
      data: {
        caches: new Promise(() => {}),
        overview: new Promise(() => {}),
        tokens: new Promise(() => {})
      } as never
    });
    expect(screen.getByText('Overview')).toBeInTheDocument();
    expect(screen.getAllByText('Loading...')).toHaveLength(4);
  });

  it('shows caches, active tokens and paths', async () => {
    render(Page, {
      data: data(
        [
          {
            name: 'main',
            public: true,
            quota: 1024 ** 3,
            size: null,
            uuid: 'cache-main'
          }
        ],
        [
          {
            exp: new Date('2099-01-01'),
            last_used: null,
            name: 'ci',
            uuid: 't1'
          },
          {
            exp: new Date('2020-01-01'),
            last_used: null,
            name: 'old',
            uuid: 't2'
          }
        ],
        {
          most_accessed: [path('hello-2.12', 3)],
          recent_pushes: [path('ripgrep-14.1', 0)]
        }
      )
    });

    expect(await screen.findByText('ci')).toBeInTheDocument();
    expect(screen.queryByText('old')).toBeNull();
    expect(screen.getByText('hello-2.12')).toBeInTheDocument();
    expect(screen.getByText('ripgrep-14.1')).toBeInTheDocument();
    expect(screen.getByText('3×')).toBeInTheDocument();
    expect(
      screen.getByText(/0\.00 \/ 1\.00 GiB \(0\.0%\)/)
    ).toBeInTheDocument();
    expect(screen.getByText(/quota\s+\(0\.0%\)/)).toBeInTheDocument();
    // Count badges: one cache, one active token
    expect(screen.getAllByText('1')).toHaveLength(2);
    expect(screen.getByText(/Expires in \d+ years · never used/)).toHaveClass(
      'text-muted-foreground'
    );
  });

  it('shows empty states', async () => {
    const { container } = render(Page, {
      data: data([], [], { most_accessed: [], recent_pushes: [] })
    });

    expect(await screen.findByText('No caches yet.')).toBeInTheDocument();
    expect(screen.getByText('No active tokens.')).toBeInTheDocument();
    expect(screen.getByText('Nothing pushed yet.')).toBeInTheDocument();
    expect(screen.getByText('Nothing pulled yet.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create token' })).toHaveAttribute(
      'href',
      '/tokens/create'
    );
    await vi.waitFor(() =>
      expect(container.querySelector('pre.shiki')?.textContent).toBe(
        'hibernation push <cache> /nix/store/...'
      )
    );
  });

  it('marks tokens that expire within a week', async () => {
    const exp = new Date(Date.now() + 2 * 24 * 3600e3);
    render(Page, {
      data: data(
        [],
        [
          {
            exp,
            last_used: new Date(),
            name: 'soon',
            uuid: 't1'
          }
        ],
        { most_accessed: [], recent_pushes: [] }
      )
    });

    expect(await screen.findByText(/Expires in 2 days/)).toHaveClass(
      'text-yellow-500'
    );
  });

  it('shows errors when the loads failed', async () => {
    render(Page, { data: data(undefined, undefined, undefined) });

    expect(
      await screen.findByText('Failed to load caches.')
    ).toBeInTheDocument();
    expect(screen.getByText('Failed to load tokens.')).toBeInTheDocument();
    expect(screen.getAllByText('Failed to load paths.')).toHaveLength(2);
  });
});
