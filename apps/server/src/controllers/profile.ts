import { db } from '@aryno/database';
import { APIError, user } from '../middleware/access';

export async function getProfile(headers: Headers) {
  const profile = await user(headers);
  return { ...profile, preferences: await db.userPreference.findUnique({ where: { userId: profile.id } }) };
}

export async function updateProfile(headers: Headers, body: { name?: string; image?: string | null; theme?: string; snap?: boolean }) {
  const { id } = await user(headers);
  if (body.image && new URL(body.image).protocol !== 'https:') throw new APIError(400, 'Use an HTTPS profile image URL.');
  await db.$transaction([
    db.user.update({ where: { id }, data: { name: body.name?.trim(), image: body.image } }),
    db.userPreference.upsert({
      where: { userId: id }, create: { userId: id, theme: body.theme, snap: body.snap }, update: { theme: body.theme, snap: body.snap },
    }),
  ]);
  return { ok: true as const };
}
