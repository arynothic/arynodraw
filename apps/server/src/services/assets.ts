import { db } from '@aryno/database';
import { MAX_IMAGE } from '@aryno/validation';
import { APIError, requireRole, withBoard } from '../middleware/access';

import { imageMime } from './image-format';

export async function uploadAsset(id: string, actor: string, file: File) {
  if (!file.size || file.size > MAX_IMAGE) throw new APIError(413, 'Images must be no larger than 5 MB.');
  const data = new Uint8Array(await file.arrayBuffer());
  const mime = imageMime(data);
  if (!mime || mime !== file.type) throw new APIError(400, 'Choose a valid PNG or JPEG up to 8192 pixels per side.');
  return withBoard(id, async (tx) => {
    await requireRole(tx, id, actor, 'edit');
    const usage = await tx.whiteboardAsset.aggregate({ where: { boardId: id }, _sum: { byteSize: true } });
    if ((usage._sum.byteSize ?? 0) + data.length > 100 * 1024 * 1024) throw new APIError(413, 'This board has reached its image storage limit.');
    return tx.whiteboardAsset.create({ data: { boardId: id, data, mime, byteSize: data.length }, select: { id: true, mime: true } });
  });
}

export async function getAsset(id: string, actor: string, assetId: string) {
  const asset = await db.$transaction(async (tx) => {
    await requireRole(tx, id, actor, 'read');
    return tx.whiteboardAsset.findFirst({ where: { id: assetId, boardId: id }, select: { data: true, mime: true } });
  }, { isolationLevel: 'RepeatableRead' });
  if (!asset) throw new APIError(404, 'Image not found.');
  return new Response(new Uint8Array(asset.data), { headers: {
    'content-type': asset.mime, 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-cache',
    'content-security-policy': "default-src 'none'; sandbox", 'cross-origin-resource-policy': 'same-site',
  } });
}
