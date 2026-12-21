import { z } from 'zod';

export const MAX_ELEMENTS = 5000;
export const MAX_UPDATE = 512 * 1024;
export const MAX_DOCUMENT = 8 * 1024 * 1024;
export const MAX_IMAGE = 5 * 1024 * 1024;
export const idSchema = z.string().uuid();
const color = z.string().regex(/^(?:#[\da-f]{6}|transparent)$/i);
export const coordinate = z.number().finite().min(-1e7).max(1e7);
export const baseElement = z.object({
  id: idSchema, x: coordinate, y: coordinate,
  width: z.number().min(0).max(1e6), height: z.number().min(0).max(1e6),
  rotation: z.number().min(-36000).max(36000),
  stroke: color, fill: color, strokeWidth: z.number().min(0).max(40),
  strokeStyle: z.enum(['solid', 'dashed', 'dotted']),
  fillStyle: z.enum(['solid', 'hachure', 'cross-hatch']),
  opacity: z.number().min(0).max(1), cornerRadius: z.number().min(0).max(500),
  roughness: z.number().min(0).max(4), z: z.number().int().min(-1e9).max(1e9),
  groupId: idSchema.nullable(), locked: z.boolean(),
  seed: z.number().int().min(1).max(2147483647), createdAt: z.number().int().nonnegative().max(8.64e15),
});
const text = {
  text: z.string().max(16000),
  fontSize: z.number().min(8).max(200),
  fontFamily: z.enum(['sans-serif', 'serif', 'monospace']),
  align: z.enum(['left', 'center', 'right']),
};
const path = z.array(coordinate).min(4).max(3000).refine((points) => points.length % 2 === 0);
export const elementSchema = z.discriminatedUnion('type', [
  baseElement.extend({ type: z.enum(['rectangle','diamond','ellipse','circle']) }).strict(),
  baseElement.extend({ type: z.enum(['text','sticky']), ...text }).strict(),
  baseElement.extend({ type: z.enum(['line','freehand']), points: path }).strict(),
  baseElement.extend({ type: z.literal('arrow'), points: path, startId: idSchema.nullable(), endId: idSchema.nullable(), arrowhead: z.enum(['end','both','none']) }).strict(),
  baseElement.extend({ type: z.literal('image'), assetId: idSchema }).strict(),
]);
export const importedBoard = z.object({
  format: z.literal('arynodraw'),
  version: z.literal(1),
  elements: z.array(elementSchema).max(MAX_ELEMENTS),
  assets: z.record(idSchema, z.string().max(Math.ceil(MAX_IMAGE * 4 / 3) + 40).regex(/^data:image\/(png|jpeg);base64,[a-z0-9+/=]+$/i)).optional(),
}).strict();
