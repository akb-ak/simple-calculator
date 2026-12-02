/**
 * Who is covered by a school licence, and until when.
 *
 * The product decision this encodes: a licence only ever ADDS teacher-facing
 * capability. Nothing a student can do today is taken away by this file, and
 * nothing here can downgrade a student below what the free app gives them.
 * Most of our users are under 18, so they cannot lawfully be sold anything in
 * the first place (a minor's contract is voidable, and payment processors
 * require the account holder to be 18+) — the buyer is a teacher or a
 * department, and what they are buying is insight into their class.
 *
 * A licence hangs off a group, because a group already IS a class: created by
 * one person, joined by code, capped at 40 members (lib/groups.js). The
 * teacher who created it is the person who pays.
 *
 *   licences/{groupId} — { status, plan, seats, currentPeriodEnd, updatedAt }
 *
 * Written only by the server, from a Stripe webhook, never by a client — a
 * client that could write this could licence itself for nothing. The
 * firestore.rules entry is read-only for group members and closed to everyone
 * else.
 *
 * Everything here is pure: no Firebase, no network, no clock of its own. The
 * caller passes `now`, which is what makes expiry and grace testable.
 */

export const PLAN_FREE = 'free';
export const PLAN_SCHOOL = 'school';

/** Stripe subscription statuses, mapped to the only question we ask. */
export const ENTITLING_STATUSES = ['active', 'trialing'];
/** Payment failed, but the class keeps working while it is sorted out. */
export const GRACE_STATUSES = ['past_due', 'unpaid'];
/** Over once the period ends, with no grace. */
export const ENDED_STATUSES = ['canceled', 'cancelled', 'incomplete_expired', 'paused'];

/**
 * How long a class keeps working after a failed payment. A card expiring
 * should not cut a teacher off mid-lesson, and chasing payment is not the
 * students' problem.
 */
export const GRACE_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The period end in epoch ms.
 *
 *   null → no end date at all, which is a deliberate open-ended grant
 *   NaN  → there IS an end date but it cannot be read
 *
 * The two must not collapse together. Treating an unreadable date as "no end
 * date" would turn a corrupt or half-written field into a perpetual free
 * licence, so a date we cannot parse entitles nobody.
 */
function periodEndMs(licence) {
  const raw = licence?.currentPeriodEnd;
  if (raw == null || raw === '') return null;
  // Accept epoch ms, a Firestore Timestamp, or an ISO string.
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
  if (typeof raw?.toMillis === 'function') {
    try {
      const ms = raw.toMillis();
      return Number.isFinite(ms) ? ms : NaN;
    } catch { return NaN; }
  }
  if (typeof raw !== 'string') return NaN;
  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? NaN : parsed;
}

/**
 * Is this licence entitling right now?
 *
 * `active`/`trialing` entitle up to the period end (a licence with no end date
 * is treated as open-ended, which is what a manually granted one looks like).
 * A failed payment entitles until the period end plus GRACE_DAYS. Anything
 * else — cancelled, expired, unknown status, no licence at all — does not.
 */
export function isLicenceActive(licence, now = Date.now()) {
  const status = String(licence?.status || '').toLowerCase();
  if (!status) return false;
  const end = periodEndMs(licence);
  if (Number.isNaN(end)) return false;   // an end date we cannot read entitles nobody

  if (ENTITLING_STATUSES.includes(status)) return end == null || now <= end;
  if (GRACE_STATUSES.includes(status)) return end != null && now <= end + GRACE_DAYS * DAY_MS;
  return false;   // ENDED_STATUSES and anything we do not recognise
}

/** Days of grace left, or 0. Lets the UI say "fix this by Friday" honestly. */
export function graceDaysLeft(licence, now = Date.now()) {
  const status = String(licence?.status || '').toLowerCase();
  if (!GRACE_STATUSES.includes(status)) return 0;
  const end = periodEndMs(licence);
  if (end == null || Number.isNaN(end)) return 0;
  return Math.max(0, Math.ceil((end + GRACE_DAYS * DAY_MS - now) / DAY_MS));
}

/**
 * The plan a student is on, given every licence visible to them.
 *
 * A student is covered if ANY group they are in holds an active licence —
 * being in one licensed class is enough, and they need not know which. `via`
 * names the group so the UI can say where it came from.
 */
export function entitlementFor(licences = {}, { groupIds = [] } = {}, now = Date.now()) {
  for (const groupId of groupIds) {
    const licence = licences[groupId];
    if (isLicenceActive(licence, now)) {
      return { plan: PLAN_SCHOOL, via: groupId, licence };
    }
  }
  return { plan: PLAN_FREE, via: null, licence: null };
}

/**
 * Has a class outgrown the seats it paid for?
 *
 * Reported, never enforced. Removing a student who already joined, because
 * their teacher bought too few seats, would punish the one person in this
 * arrangement with no way to fix it. The teacher is told; the students keep
 * working.
 */
export function seatOverage(licence, memberCount) {
  const seats = Number(licence?.seats);
  if (!Number.isFinite(seats) || seats <= 0) return 0;
  return Math.max(0, Math.round(memberCount) - seats);
}

/** True when this uid is the person who would be billed for the group. */
export function isBillingOwner(group, uid) {
  return !!uid && !!group && group.createdBy === uid;
}
