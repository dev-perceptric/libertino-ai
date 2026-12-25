import { shapesOf } from '../../homepage/pixels.mjs';

// The homepage's pixel art, for the app. An icon is drawn on a grid of 12 squares, so `size` is the width of those 12.
const GRID = 12;
const ICON_SIZE = 18;

type Props = { name: string; size?: number; className?: string };

export function Pixel({ name, size = ICON_SIZE, className }: Props) {
  const { w, h, paths } = shapesOf(name);
  const square = size / GRID;
  return (
    <svg className={`px ${className ?? ''}`.trim()} width={w * square} height={h * square} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" focusable="false">
      {paths.map((p) => <path key={p.fill} fill={p.fill} d={p.d} />)}
    </svg>
  );
}
