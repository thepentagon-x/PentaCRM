import { afterEach, expect, it, vi } from 'vitest';
import { api } from './api';

afterEach(() => vi.unstubAllGlobals());

it('never sends a request whose id would change the path', async () => {
  const fetch = vi.fn(async () => new Response('{}'));
  vi.stubGlobal('fetch', fetch);
  for (const id of ['../users/1', '..', '.', '%2e%2e', 'a%2Fb', 'x?y=1', 'x#y', 'a\\b', '']) {
    await expect(api(`/tasks/${id}`, { method: 'DELETE' }), id).rejects.toMatchObject({ status: 404 });
  }
  expect(fetch).not.toHaveBeenCalled();
  await api('/tasks/3f0c1f7e-6f0f-4f43-9d0c-0a5f4f1f2b11');
  expect(fetch).toHaveBeenCalledOnce();
});
