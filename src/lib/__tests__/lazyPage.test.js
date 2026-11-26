import { describe, it, expect, vi } from 'vitest';
import { lazyPage } from '../lazyPage.js';

// React.lazy only calls the factory when rendered, so pull it back out.
const factoryOf = (component) => component._payload._result;

const chunkError = () => new Error(
  'Failed to fetch dynamically imported module: https://revizenai.co.uk/assets/TopicHub-afGtPRzk.js');

describe('lazyPage (crash reports: chunk load failures)', () => {
  it('loads the page normally', async () => {
    const page = { default: () => null };
    const load = vi.fn(() => Promise.resolve(page));
    await expect(factoryOf(lazyPage(load))()).resolves.toBe(page);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('retries once, which covers a blip on a flaky connection', async () => {
    const page = { default: () => null };
    const load = vi.fn()
      .mockRejectedValueOnce(chunkError())
      .mockResolvedValueOnce(page);
    await expect(factoryOf(lazyPage(load))()).resolves.toBe(page);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('gives up after the retry and still reports the failure', async () => {
    const load = vi.fn(() => Promise.reject(chunkError()));
    await expect(factoryOf(lazyPage(load))()).rejects.toThrow(/dynamically imported/);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
