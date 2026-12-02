import { describe, it, expect } from 'vitest';
import {
  isLicenceActive, graceDaysLeft, entitlementFor, seatOverage, isBillingOwner,
  PLAN_FREE, PLAN_SCHOOL, GRACE_DAYS,
} from '../entitlements.js';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-02T12:00:00Z');
const iso = (offsetDays) => new Date(NOW + offsetDays * DAY).toISOString();

describe('isLicenceActive', () => {
  it('entitles an active licence inside its period', () => {
    expect(isLicenceActive({ status: 'active', currentPeriodEnd: iso(10) }, NOW)).toBe(true);
  });

  it('entitles a trial', () => {
    expect(isLicenceActive({ status: 'trialing', currentPeriodEnd: iso(5) }, NOW)).toBe(true);
  });

  it('treats a licence with no end date as open-ended, for a manual grant', () => {
    expect(isLicenceActive({ status: 'active' }, NOW)).toBe(true);
  });

  it('stops entitling an active licence once its period has passed', () => {
    expect(isLicenceActive({ status: 'active', currentPeriodEnd: iso(-1) }, NOW)).toBe(false);
  });

  it('keeps a class working through the grace period after a failed payment', () => {
    const licence = { status: 'past_due', currentPeriodEnd: iso(-3) };
    expect(isLicenceActive(licence, NOW)).toBe(true);
  });

  it('ends entitlement once grace runs out', () => {
    const licence = { status: 'past_due', currentPeriodEnd: iso(-(GRACE_DAYS + 1)) };
    expect(isLicenceActive(licence, NOW)).toBe(false);
  });

  it('gives no grace to a cancelled licence', () => {
    expect(isLicenceActive({ status: 'canceled', currentPeriodEnd: iso(-1) }, NOW)).toBe(false);
    expect(isLicenceActive({ status: 'cancelled', currentPeriodEnd: iso(-1) }, NOW)).toBe(false);
  });

  it('refuses anything missing, unknown or malformed rather than guessing', () => {
    expect(isLicenceActive(undefined, NOW)).toBe(false);
    expect(isLicenceActive({}, NOW)).toBe(false);
    expect(isLicenceActive({ status: 'something_new', currentPeriodEnd: iso(10) }, NOW)).toBe(false);
    expect(isLicenceActive({ status: 'active', currentPeriodEnd: 'not a date' }, NOW)).toBe(false);
  });

  it('accepts epoch ms and a Firestore Timestamp, not just an ISO string', () => {
    expect(isLicenceActive({ status: 'active', currentPeriodEnd: NOW + DAY }, NOW)).toBe(true);
    const stamp = { toMillis: () => NOW + DAY };
    expect(isLicenceActive({ status: 'active', currentPeriodEnd: stamp }, NOW)).toBe(true);
  });
});

describe('graceDaysLeft', () => {
  it('counts the days a teacher has left to fix a payment', () => {
    expect(graceDaysLeft({ status: 'past_due', currentPeriodEnd: iso(-4) }, NOW)).toBe(GRACE_DAYS - 4);
  });

  it('is zero for a healthy licence, so nothing is nagged about', () => {
    expect(graceDaysLeft({ status: 'active', currentPeriodEnd: iso(10) }, NOW)).toBe(0);
  });

  it('never goes negative', () => {
    expect(graceDaysLeft({ status: 'past_due', currentPeriodEnd: iso(-99) }, NOW)).toBe(0);
  });
});

describe('entitlementFor', () => {
  const active = { status: 'active', currentPeriodEnd: iso(30) };
  const dead = { status: 'canceled', currentPeriodEnd: iso(-30) };

  it('covers a student through any one licensed group they are in', () => {
    const r = entitlementFor({ g2: active }, { groupIds: ['g1', 'g2'] }, NOW);
    expect(r.plan).toBe(PLAN_SCHOOL);
    expect(r.via).toBe('g2');
  });

  it('leaves a student on free when no group they are in is licensed', () => {
    expect(entitlementFor({ g1: dead }, { groupIds: ['g1'] }, NOW).plan).toBe(PLAN_FREE);
  });

  it('is free for someone in no groups at all', () => {
    expect(entitlementFor({}, { groupIds: [] }, NOW)).toEqual({ plan: PLAN_FREE, via: null, licence: null });
  });

  it('copes with being called with nothing', () => {
    expect(entitlementFor().plan).toBe(PLAN_FREE);
  });

  it('ignores licences for groups the student is not in', () => {
    expect(entitlementFor({ other: active }, { groupIds: ['g1'] }, NOW).plan).toBe(PLAN_FREE);
  });
});

describe('seatOverage', () => {
  it('reports how many students are over the seats bought', () => {
    expect(seatOverage({ seats: 30 }, 34)).toBe(4);
  });

  it('is zero when within seats', () => {
    expect(seatOverage({ seats: 30 }, 30)).toBe(0);
    expect(seatOverage({ seats: 30 }, 12)).toBe(0);
  });

  it('reports nothing when seats are unset, rather than assuming zero seats', () => {
    // A manually granted licence has no seat count; it must not read as
    // "everyone is over the limit".
    expect(seatOverage({}, 40)).toBe(0);
    expect(seatOverage({ seats: 0 }, 40)).toBe(0);
    expect(seatOverage(undefined, 40)).toBe(0);
  });
});

describe('isBillingOwner', () => {
  it('is the teacher who created the group', () => {
    expect(isBillingOwner({ createdBy: 'teacher1' }, 'teacher1')).toBe(true);
    expect(isBillingOwner({ createdBy: 'teacher1' }, 'student9')).toBe(false);
  });

  it('is nobody when either side is missing', () => {
    expect(isBillingOwner(null, 'teacher1')).toBe(false);
    expect(isBillingOwner({ createdBy: 'teacher1' }, undefined)).toBe(false);
  });
});
