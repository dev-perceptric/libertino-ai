export type Shapes = { w: number; h: number; paths: { fill: string; d: string }[] };
export const shapesOf: (name: string) => Shapes;
export const pixel: (name: string, size?: number, cls?: string) => string;
export const NAMES: string[];
