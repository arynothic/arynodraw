export const shapes = ['rectangle', 'diamond', 'ellipse', 'circle', 'line', 'arrow', 'freehand', 'text', 'sticky', 'image'] as const;
export type Shape = typeof shapes[number];
export type Tool = Shape | 'select' | 'hand' | 'eraser';
export type Point = { x: number; y: number };
export type Role = 'OWNER' | 'EDITOR' | 'VIEWER';
export type MemberRole = Exclude<Role, 'OWNER'>;

export interface ElementBase {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  stroke: string;
  fill: string;
  strokeWidth: number;
  strokeStyle: 'solid' | 'dashed' | 'dotted';
  fillStyle: 'solid' | 'hachure' | 'cross-hatch';
  opacity: number;
  cornerRadius: number;
  roughness: number;
  z: number;
  groupId: string | null;
  locked: boolean;
  seed: number;
  createdAt: number;
}
export interface TextProperties {
  text: string;
  fontSize: number;
  fontFamily: 'sans-serif' | 'serif' | 'monospace';
  align: 'left' | 'center' | 'right';
}
type Geometry = ElementBase & { type: 'rectangle' | 'diamond' | 'ellipse' | 'circle' };
type Textual = ElementBase & TextProperties & { type: 'text' | 'sticky' };
type Freehand = ElementBase & { type: 'freehand'; points: number[] };
type Line = ElementBase & { type: 'line'; points: number[] };
type Arrow = ElementBase & {
  type: 'arrow'; points: number[]; startId: string | null; endId: string | null;
  arrowhead: 'end' | 'both' | 'none';
};
type Image = ElementBase & { type: 'image'; assetId: string };
export type BoardElement = Geometry | Textual | Freehand | Line | Arrow | Image;
export type ElementPatch = Partial<ElementBase & TextProperties & Pick<Arrow, 'points' | 'startId' | 'endId' | 'arrowhead'>>;
export interface PublicUser { id: string; name: string; image: string | null }
export interface BoardIdentity {
  id: string;
  title: string;
  role: Role;
  revision: number;
  owner: PublicUser;
  members: { user: PublicUser; role: MemberRole }[];
  starred: boolean;
  preview: Pick<BoardElement, "type" | "x" | "y" | "width" | "height" | "fill">[];
  updatedAt: string;
  archivedAt: string | null;
  deletedAt: string | null;
  linkSharing: boolean;
}
export interface Presence {
  user: PublicUser & { color: string };
  cursor: Point | null;
  selected: string[];
  tool: Tool;
  preview?: Pick<BoardElement, "id" | "x" | "y" | "width" | "height" | "rotation">[];
}
export type ServerEvent =
  | { type: 'ready'; role: Role; user: PublicUser }
  | { type: 'permission'; role: Role | null }
  | { type: 'received'; seq: number }
  | { type: 'saved'; seq: number; revision: number }
  | { type: 'error'; message: string; fatal: boolean; status?: number }
  | { type: 'ping' };
