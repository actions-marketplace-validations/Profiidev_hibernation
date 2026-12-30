import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/svelte';

const TokenRules = (await import('#routes/tokens/TokenRules.svelte')).default;

const cache = (uuid: string, has_write_access: boolean) => ({
  has_write_access,
  name: uuid,
  public: false,
  quota: 0,
  uuid
});
const rule = (uuid: string, push = false) => ({
  cache: uuid,
  delete: false,
  exclude: [],
  include: [],
  pull: true,
  push
});

describe('token rules', () => {
  it('only allows push/delete on caches with write access', () => {
    render(TokenRules, {
      caches: [cache('w', true), cache('v', false), cache('v2', false)],
      rules: [rule('w'), rule('v'), rule('v2', true)]
    });
    const state = (name: string) =>
      screen
        .getAllByRole('checkbox', { name })
        .map((c) => c.hasAttribute('disabled'));
    expect(state('pull')).toEqual([false, false, false]);
    expect(state('delete')).toEqual([false, true, true]);
    // An already granted push on a view-only cache can still be removed
    expect(state('push')).toEqual([false, true, false]);
  });
});
