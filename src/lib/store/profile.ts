/**
 * The user's own details.
 *
 * Three of the portal's seven enrollment fields never come off a bill — name,
 * mobile and address. Storing them once is what turns enrollment into
 * photo → confirm → paste.
 */

import { db } from './db';
import type { ProfileRecord } from './db';

export const EMPTY_PROFILE: ProfileRecord = {
  id: 'me',
  name: '',
  mobile: '',
  address: '',
  onboardedAt: null,
  devanagariDigits: true,
};

export async function getProfile(): Promise<ProfileRecord> {
  const stored = await (await db()).get('profile', 'me');
  return stored ?? EMPTY_PROFILE;
}

export async function saveProfile(patch: Partial<ProfileRecord>): Promise<ProfileRecord> {
  const database = await db();
  const current = (await database.get('profile', 'me')) ?? EMPTY_PROFILE;
  const next: ProfileRecord = { ...current, ...patch, id: 'me' };
  await database.put('profile', next);
  return next;
}

/** Nepali mobile numbers are ten digits and start 97 or 98. */
export function isValidMobile(raw: string): boolean {
  return /^9[78]\d{8}$/.test(raw.replace(/\D/g, ''));
}

export function isProfileComplete(profile: ProfileRecord): boolean {
  return (
    profile.name.trim().length > 1 &&
    isValidMobile(profile.mobile) &&
    profile.address.trim().length > 1
  );
}
