import type { Network } from '@libertino/contracts';
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text as Plain, View, type StyleProp, type TextProps, type ViewStyle } from 'react-native';
import { SvgXml } from 'react-native-svg';
import Svg, { Path } from 'react-native-svg';
import logos from '@/data/logos.json';
import pixels from '@/data/pixels.json';
import { C, F, ROUND } from '@/lib/theme';

type Shapes = { w: number; h: number; paths: { fill: string; d: string }[] };
// Two the web app has no need of.
const rows = (...widths: [number, number][]) => widths.map(([x, w], y) => `M${x} ${y}h${w}v1h-${w}z`).join('');
const PIXELS: Record<string, Shapes> = {
  ...pixels,
  play: { w: 12, h: 12, paths: [{ fill: 'currentColor', d: rows([2, 2], [2, 4], [2, 5], [2, 7], [2, 8], [2, 9], [2, 9], [2, 8], [2, 7], [2, 5], [2, 4], [2, 2]) }] },
  pause: { w: 12, h: 12, paths: [{ fill: 'currentColor', d: 'M2 1h3v10h-3zM7 1h3v10h-3z' }] },
};
const LOGOS: Record<string, string> = logos;
const GRID = 12;

// An icon is drawn on a grid of 12 squares, so `size` is the width of those 12.
export function Pixel({ name, size = 18, color = C.ink }: { name: string; size?: number; color?: string }) {
  const art = PIXELS[name];
  if (!art) return null;
  const square = size / GRID;
  return (
    <Svg width={art.w * square} height={art.h * square} viewBox={`0 0 ${art.w} ${art.h}`} accessible={false}>
      {art.paths.map((p) => <Path key={p.fill} fill={p.fill === 'currentColor' ? color : p.fill} d={p.d} />)}
    </Svg>
  );
}

// Makers whose name isn't their logo's file name.
const MARKS: Record<string, string> = { 'x-ai': 'xai', 'meta-llama': 'meta', kwaivgi: 'kling', alibaba: 'alibaba', 'bytedance-seed': 'bytedance', mistralai: 'mistral' };
export function MakerLogo({ id, size = 22 }: { id: string; size?: number }) {
  const maker = id.split('/')[0];
  const xml = LOGOS[MARKS[maker] ?? maker];
  return xml ? <SvgXml xml={xml} width={size} height={size} color={C.ink} /> : <Pixel name="star" size={size / 3} />;
}

export function NetworkLogo({ network, size = 24 }: { network: Network; size?: number }) {
  return <SvgXml xml={LOGOS[network]} width={size} height={size} color={C.ink} />;
}

const LOOKS = StyleSheet.create({
  title: { fontFamily: F.head, fontSize: 32, lineHeight: 37, letterSpacing: -0.8, color: C.ink },
  heading: { fontFamily: F.head, fontSize: 21, lineHeight: 27, letterSpacing: -0.2, color: C.ink },
  label: { fontFamily: F.head, fontSize: 17, lineHeight: 23, color: C.ink },
  body: { fontFamily: F.body, fontSize: 16, lineHeight: 24, color: C.inkSoft },
  strong: { fontFamily: F.strong, fontSize: 15, lineHeight: 21, color: C.ink },
  note: { fontFamily: F.body, fontSize: 14, lineHeight: 20, color: C.inkMuted },
});
export function Text({ look = 'body', color, style, ...rest }: TextProps & { look?: keyof typeof LOOKS; color?: string }) {
  return <Plain {...rest} style={[LOOKS[look], color ? { color } : null, style]} />;
}

// Small controls that sit in a row stop growing here, so large text still fits beside its neighbors.
export const BIGGEST = 1.35;

type ButtonProps = { label: string; onPress: () => void; icon?: string; tone?: 'dark' | 'line' | 'danger'; disabled?: boolean; style?: StyleProp<ViewStyle> };
export function Button({ label, onPress, icon, tone = 'dark', disabled, style }: ButtonProps) {
  const color = disabled ? C.inkMuted : tone === 'dark' ? C.white : tone === 'danger' ? C.red : C.ink;
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [S.button, tone === 'dark' ? S.dark : S.lined, disabled && S.off, pressed && { opacity: 0.8 }, style]}>
      {icon ? <Pixel name={icon} size={16} color={color} /> : null}
      <Text look="label" color={color}>{label}</Text>
    </Pressable>
  );
}

export function Chip({ label, icon, on, onPress }: { label: string; icon?: string; on?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} onPress={onPress} style={[S.chip, on && S.chipOn]}>
      {icon ? <Pixel name={icon} size={14} color={on ? C.white : C.ink} /> : null}
      <Text look="strong" color={on ? C.white : C.ink}>{label}</Text>
    </Pressable>
  );
}

export const Card = ({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) => <View style={[S.card, style]}>{children}</View>;

// Runs something slow, and keeps whether it's busy and what went wrong.
export const useTask = () => {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(null);
    try {
      await work();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'That didn’t go through. Please try again in a minute.');
    }
    setBusy(false);
  };
  return { busy, problem, run };
};
export const Problem = ({ children }: { children: string | null }) => (children ? <Text look="note" color={C.red} accessibilityRole="alert">{children}</Text> : null);

const S = StyleSheet.create({
  button: { minHeight: 50, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 18, borderRadius: ROUND },
  dark: { backgroundColor: C.ink },
  lined: { backgroundColor: C.white, borderWidth: 1, borderColor: C.lineStrong },
  off: { backgroundColor: C.sandDeep, borderColor: C.sandDeep },
  chip: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, borderWidth: 1, borderColor: C.lineStrong, borderRadius: ROUND, backgroundColor: C.white },
  chipOn: { backgroundColor: C.ink, borderColor: C.ink },
  card: { gap: 16, padding: 16, borderWidth: 1, borderColor: C.line, borderRadius: ROUND, backgroundColor: C.white },
});
