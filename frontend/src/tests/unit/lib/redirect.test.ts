import { describe, expect, it } from 'vitest';
import {
  buildLoginUrl,
  getRedirectTarget,
  isSafeRedirectPath
} from '#lib/redirect.ts';

describe('isSafeRedirectPath', () => {
  it.each([
    '/',
    '/caches',
    '/caches/abc/search?q=hello',
    '/password/reset?token=x',
    '/login-help',
    '/loginx',
    '/a#frag',
    '/%2Fevil.com'
  ])('accepts %s', (path) => {
    expect(isSafeRedirectPath(path)).toBe(true);
  });

  it.each([
    '',
    'caches',
    '//evil.com',
    '///evil.com',
    'http://evil.com',
    'https://evil.com/path',
    // oxlint-disable-next-line no-script-url
    'javascript:alert(1)',
    ' /caches',
    '/login',
    '/login?redirect=%2Fcaches',
    '/login#x',
    '/./login',
    '/caches/../login'
  ])('rejects %s', (path) => {
    expect(isSafeRedirectPath(path)).toBe(false);
  });
});

describe('buildLoginUrl', () => {
  it.each(['//evil.com', '/login', 'http://evil.com', ''])(
    'returns bare /login for unsafe %s',
    (path) => {
      expect(buildLoginUrl(path)).toBe('/login');
    }
  );

  it('appends an encoded redirect query for a safe path', () => {
    expect(buildLoginUrl('/caches')).toBe('/login?redirect=%2Fcaches');
    expect(buildLoginUrl('/groups/1?tab=2&x=y')).toBe(
      '/login?redirect=%2Fgroups%2F1%3Ftab%3D2%26x%3Dy'
    );
  });

  it('round-trips through getRedirectTarget', () => {
    const path = '/caches/a b?q=c&d=e';
    const url = new URL(buildLoginUrl(path), 'http://localhost');
    // The target comes back normalized, with the space encoded
    expect(getRedirectTarget(url.searchParams)).toBe('/caches/a%20b?q=c&d=e');
  });
});

describe('getRedirectTarget', () => {
  it('returns a validated redirect param', () => {
    expect(getRedirectTarget(new URLSearchParams('redirect=%2Fcaches'))).toBe(
      '/caches'
    );
  });

  it.each(['', 'redirect=', 'redirect=//evil.com', 'redirect=/login'])(
    'falls back to / for %j',
    (query) => {
      expect(getRedirectTarget(new URLSearchParams(query))).toBe('/');
    }
  );

  it('uses the first redirect param when repeated', () => {
    expect(
      getRedirectTarget(new URLSearchParams('redirect=/a&redirect=//evil'))
    ).toBe('/a');
  });

  it('honours a custom fallback', () => {
    expect(getRedirectTarget(new URLSearchParams(), '/account')).toBe(
      '/account'
    );
    expect(
      getRedirectTarget(new URLSearchParams('redirect=//evil'), '/account')
    ).toBe('/account');
  });
});

describe('redirect hardening', () => {
  it.each([
    String.raw`/\evil.com`,
    String.raw`/\/evil.com`,
    '/\t/evil.com',
    '/\n/evil.com',
    '/\r\nSet-Cookie:x',
    '/\u0000/evil.com',
    '/\u007f',
    '/login/',
    '/login/extra',
    '/./login',
    '/a/../login'
  ])('rejects %j', (path) => {
    expect(isSafeRedirectPath(path)).toBe(false);
  });

  it('returns the normalized path', () => {
    expect(
      getRedirectTarget(new URLSearchParams('redirect=/a/../next?x=1%23y'))
    ).toBe('/next?x=1#y');
  });

  it('falls back on backslash and control character tricks', () => {
    const params = new URLSearchParams();
    params.set('redirect', String.raw`/\evil.com`);
    expect(getRedirectTarget(params)).toBe('/');
    params.set('redirect', '/\t/evil.com');
    expect(getRedirectTarget(params)).toBe('/');
  });
});
