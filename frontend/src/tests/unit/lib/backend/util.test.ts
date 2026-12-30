import { describe, expect, it, vi } from 'vitest';

const get = vi.fn();
vi.mock('@profidev/pleiades/backend', () => ({
  get: (...args: unknown[]) => get(...args)
}));

const { relativeTime, sendCliCode, size_to_gib } =
  await import('#lib/backend/util.svelte.ts');

describe('size_to_gib', () => {
  it.each([
    [0, 0],
    [1024 ** 3, 1],
    [1.5 * 1024 ** 3, 1.5],
    [512 * 1024 ** 2, 0.5]
  ])('converts %d bytes to %d GiB', (bytes, gib) => {
    expect(size_to_gib(bytes)).toBe(gib);
  });
});

describe('sendCliCode', () => {
  it('hands the code to the local cli listener and returns its result', async () => {
    get.mockResolvedValue('ok');
    expect(await sendCliCode('abc123')).toBe('ok');
    expect(get).toHaveBeenCalledWith('http://localhost:16401?code=abc123');
  });
});

describe('relativeTime', () => {
  const now = new Date('2026-06-01T12:00:00Z').getTime();
  it.each([
    ['2026-06-01T12:00:20Z', 'in 20 seconds'],
    ['2026-06-01T11:55:00Z', '5 minutes ago'],
    ['2026-06-01T15:00:00Z', 'in 3 hours'],
    ['2026-05-31T12:00:00Z', 'yesterday'],
    ['2026-06-04T12:00:00Z', 'in 3 days'],
    ['2026-08-01T12:00:00Z', 'in 2 months'],
    ['2024-06-01T12:00:00Z', '2 years ago']
  ])('formats %s as %s', (date, text) => {
    expect(relativeTime(date, now)).toBe(text);
  });
});
