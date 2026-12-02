// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * billing.js reads import.meta.env at module load, so each case imports it
 * fresh with the env it wants rather than trying to mutate a frozen value.
 */
async function loadBilling(url) {
  vi.resetModules();
  vi.stubEnv('VITE_BILLING_URL', url ?? '');
  return import('../billing.js');
}

beforeEach(() => { vi.resetModules(); });
afterEach(() => { vi.unstubAllEnvs(); });

describe('billingConfigured', () => {
  it('is off when no URL is set, so no checkout button can appear', async () => {
    const { billingConfigured, checkoutUrlFor } = await loadBilling('');
    expect(billingConfigured()).toBe(false);
    expect(checkoutUrlFor('group1')).toBeNull();
  });

  it('is off for whitespace, not just an empty string', async () => {
    const { billingConfigured } = await loadBilling('   ');
    expect(billingConfigured()).toBe(false);
  });

  it('is on once a URL is configured', async () => {
    const { billingConfigured } = await loadBilling('https://buy.stripe.com/test_123');
    expect(billingConfigured()).toBe(true);
  });
});

describe('checkoutUrlFor', () => {
  it('attaches the group id so the webhook can tell which class was paid for', async () => {
    const { checkoutUrlFor } = await loadBilling('https://buy.stripe.com/test_123');
    const url = new URL(checkoutUrlFor('group42'));
    expect(url.searchParams.get('client_reference_id')).toBe('group42');
    expect(url.origin + url.pathname).toBe('https://buy.stripe.com/test_123');
  });

  it('keeps any query already on the configured URL', async () => {
    const { checkoutUrlFor } = await loadBilling('https://buy.stripe.com/test_123?utm_source=app');
    const url = new URL(checkoutUrlFor('group42'));
    expect(url.searchParams.get('utm_source')).toBe('app');
    expect(url.searchParams.get('client_reference_id')).toBe('group42');
  });

  it('refuses a checkout with no group, which would be unmatchable money', async () => {
    const { checkoutUrlFor } = await loadBilling('https://buy.stripe.com/test_123');
    expect(checkoutUrlFor('')).toBeNull();
    expect(checkoutUrlFor(null)).toBeNull();
    expect(checkoutUrlFor(undefined)).toBeNull();
  });

  it('refuses a group id Stripe would reject', async () => {
    const { checkoutUrlFor } = await loadBilling('https://buy.stripe.com/test_123');
    expect(checkoutUrlFor('has space')).toBeNull();
    expect(checkoutUrlFor('x'.repeat(201))).toBeNull();
  });
});

describe('consumeBillingReturn', () => {
  it('reports a successful return', async () => {
    const { consumeBillingReturn } = await loadBilling('https://buy.stripe.com/test_123');
    expect(consumeBillingReturn('?billing=success')).toBe('success');
  });

  it('reports a cancelled one', async () => {
    const { consumeBillingReturn } = await loadBilling('https://buy.stripe.com/test_123');
    expect(consumeBillingReturn('?billing=cancelled')).toBe('cancelled');
  });

  it('ignores an ordinary page load', async () => {
    const { consumeBillingReturn } = await loadBilling('https://buy.stripe.com/test_123');
    expect(consumeBillingReturn('')).toBeNull();
    expect(consumeBillingReturn('?other=1')).toBeNull();
    expect(consumeBillingReturn('?billing=whatever')).toBeNull();
  });

  it('strips the flag so a refresh does not show the message twice', async () => {
    const { consumeBillingReturn } = await loadBilling('https://buy.stripe.com/test_123');
    window.history.replaceState({}, '', '/groups?billing=success&keep=1');
    expect(consumeBillingReturn(window.location.search)).toBe('success');
    expect(window.location.search).toBe('?keep=1');
  });
});
