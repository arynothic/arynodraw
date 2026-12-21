import type { PublicUser } from '@aryno/types';

export function Avatar({ user, color, size = 28 }: { user: Pick<PublicUser, 'name' | 'image'>; color?: string; size?: number }) {
  const initials = user.name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('');
  return <span className="avatar" title={user.name} style={{ width: size, height: size, backgroundColor: color || undefined }}>
    {user.image?.startsWith('https://') ? <img src={user.image} alt={user.name} referrerPolicy="no-referrer" /> : initials || '?'}
  </span>;
}
