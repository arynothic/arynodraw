'use client';

import { memo, useEffect, useMemo, useState } from 'react';
import { Arrow, Ellipse, Group, Image as KonvaImage, Line, Path, Rect, Text } from 'react-konva';
import rough from 'roughjs';
import type { BoardElement } from '@aryno/types';
import { assetUrl } from '@/lib/api';
import { elementInk } from './appearance';

const generator = rough.generator();
const dashes = { solid: [], dashed: [10, 7], dotted: [2, 5] };

export function roughPaths(element: BoardElement) {
  const { type, width, height, seed, roughness, stroke, fill, fillStyle, strokeWidth, strokeStyle } = element;
  const options = { seed, roughness, stroke, fill: fill === 'transparent' ? undefined : fill, fillStyle, strokeWidth, strokeLineDash: dashes[strokeStyle] };
  if (!roughness) return null;
  if (type === 'rectangle') return generator.toPaths(generator.rectangle(0, 0, width, height, options));
  if (type === 'diamond') return generator.toPaths(generator.polygon([[width / 2, 0], [width, height / 2], [width / 2, height], [0, height / 2]], options));
  if (type === 'ellipse' || type === 'circle') return generator.toPaths(generator.ellipse(width / 2, height / 2, width, height, options));
  if (type === 'line') return generator.toPaths(generator.linearPath(element.points.flatMap((x, index) =>
    index % 2 === 0 ? [[x, element.points[index + 1]] as [number, number]] : []), options));
  return null;
}

function AssetImage({ boardId, element, dark }: { boardId: string; element: Extract<BoardElement, { type: 'image' }>; dark: boolean }) {
  const [image, setImage] = useState<HTMLImageElement>();
  useEffect(() => {
    const asset = new window.Image();
    asset.crossOrigin = 'use-credentials';
    asset.onload = () => setImage(asset);
    asset.src = assetUrl(boardId, element.assetId);
    return () => { asset.onload = null; };
  }, [boardId, element.assetId]);
  return image ? <KonvaImage image={image} width={element.width} height={element.height} />
    : <Rect width={element.width} height={element.height} fill={dark ? '#222e3e' : '#e3ebf6'} cornerRadius={5} />;
}

export const RenderElement = memo(function RenderElement({ element, boardId, textEditing = false, dark = false }:
  { element: BoardElement; boardId: string; textEditing?: boolean; dark?: boolean }) {
  const stroke = elementInk(element, dark);
  const paths = useMemo(() => roughPaths(stroke === element.stroke ? element : { ...element, stroke }), [element, stroke]);
  const common = { stroke, strokeWidth: element.strokeWidth, dash: dashes[element.strokeStyle], fill: element.fill,
    lineJoin: 'round' as const, lineCap: 'round' as const, hitStrokeWidth: Math.max(12, element.strokeWidth + 5) };
  const { width, height } = element;
  if (paths) return <Group>
    <Rect width={width} height={height} fill="#000000" opacity={0.001} />
    {paths.map((path, index) => <Path key={index} data={path.d} fill={path.fill} stroke={path.stroke}
      strokeWidth={path.strokeWidth} dash={dashes[element.strokeStyle]} lineJoin="round" fillRule="evenodd" />)}
  </Group>;
  switch (element.type) {
    case 'rectangle': return <Rect width={width} height={height} cornerRadius={Math.min(element.cornerRadius, width / 2, height / 2)} {...common} />;
    case 'ellipse':
    case 'circle': return <Ellipse x={width / 2} y={height / 2} radiusX={width / 2} radiusY={height / 2} {...common} />;
    case 'diamond': return <Line points={[width / 2, 0, width, height / 2, width / 2, height, 0, height / 2]} closed {...common} />;
    case 'line': return <Line points={element.points} {...common} fill={undefined} />;
    case 'freehand': return <Line points={element.points} tension={0.35} {...common} fill={undefined} />;
    case 'arrow': return <Arrow points={element.points} {...common} fill={stroke} pointerLength={10 + element.strokeWidth}
      pointerWidth={8 + element.strokeWidth} pointerAtBeginning={element.arrowhead === 'both'} pointerAtEnding={element.arrowhead !== 'none'} />;
    case 'image': return <AssetImage boardId={boardId} element={element} dark={dark} />;
    case 'text':
    case 'sticky': return <Group>
      <Rect width={width} height={height} fill={element.fill} cornerRadius={Math.min(element.cornerRadius, width / 2, height / 2)}
        stroke={element.type === 'sticky' ? stroke : undefined} strokeWidth={element.type === 'sticky' ? Math.min(1, element.strokeWidth) : 0} />
      {!textEditing && <Text text={element.text || 'Double-click to edit'} x={element.type === 'sticky' ? 12 : 3} y={element.type === 'sticky' ? 12 : 2}
        fontSize={element.fontSize} width={Math.max(1, width - (element.type === 'sticky' ? 24 : 6))}
        height={Math.max(1, height - (element.type === 'sticky' ? 24 : 4))} fontFamily={element.fontFamily} align={element.align}
        fill={stroke} lineHeight={1.26} ellipsis verticalAlign={element.type === 'sticky' && element.align === 'center' ? 'middle' : 'top'} />}
    </Group>;
  }
});
