import { beforeEach, expect, it, vi } from 'vitest';

// The adapter swaps `cloudflare:workers` for a Node stub that reads its bindings from this global.
const limit = vi.hoisted(() => {
  const limit = vi.fn();
  Object.assign(globalThis, { __sveltekit_cloudflare_platform: { env: { SEARCH_PARSE_LIMITER: { limit } } } });
  return limit;
});
vi.mock('$app/env', () => ({ dev: false }));
vi.mock('$app/env/private', () => ({ ADMIN_DASHBOARD_PASS: 'test-pass' }));

import { actions } from './+page.server';

const cookies = { set: vi.fn() };
const login = (password: string) => {
  const body = new FormData();
  body.set('password', password);
  const url = new URL('https://example.com/admin/login');
  return actions.login!({ request: new Request(url, { method: 'POST', body }), cookies, url, getClientAddress: () => '192.0.2.1' } as never);
};

beforeEach(() => vi.clearAllMocks());

it('refuses even the right password once the address is over the limit', async () => {
  limit.mockResolvedValue({ success: false });
  expect(await login('test-pass')).toMatchObject({ status: 429, data: { limited: true } });
  expect(limit).toHaveBeenCalledWith({ key: 'login:192.0.2.1' });
  expect(cookies.set).not.toHaveBeenCalled();
});

it('checks the password under the limit', async () => {
  limit.mockResolvedValue({ success: true });
  expect(await login('nope')).toMatchObject({ status: 401 });
  await expect(login('test-pass')).rejects.toMatchObject({ status: 303 });
  expect(cookies.set).toHaveBeenCalledOnce();
});
