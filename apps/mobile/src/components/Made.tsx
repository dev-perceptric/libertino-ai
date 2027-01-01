import type { Creation } from '@libertino/contracts';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useVideoPlayer, VideoView } from 'expo-video';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { SCENES } from '@/data/art';
import { C, ROUND } from '@/lib/theme';
import { clock, ICONS, modelName, nameOf } from '@/lib/words';
import { Pixel, Text } from './ui';

// The first picture of a video, standing still.
export function Still({ url }: { url: string }) {
  const player = useVideoPlayer(url, (p) => { p.muted = true; });
  return <VideoView player={player} style={S.fill} nativeControls={false} contentFit="cover" />;
}

function Shown({ creation }: { creation: Creation }) {
  const { kind, status, url } = creation;
  if (status === 'working') return <View style={S.wait}><ActivityIndicator color={C.ink} /><Text look="note">We’re making this now</Text></View>;
  if (status === 'failed' || !url) return <View style={S.wait}><Pixel name="warn" size={26} /><Text look="note" numberOfLines={4} style={{ textAlign: 'center' }}>{creation.problem}</Text></View>;
  if (kind === 'image') return <Image source={url} style={S.fill} contentFit="cover" />;
  return kind === 'video' ? <Still url={url} /> : <Image source={SCENES[kind]} style={S.fill} contentFit="cover" />;
}

export function MadeGrid({ list }: { list: Creation[] }) {
  const router = useRouter();
  return (
    <View style={S.grid}>
      {list.map((c) => (
        <Pressable key={c.id} accessibilityRole="button" accessibilityLabel={`${nameOf(c)}, ${modelName(c.model) ?? ''}`} onPress={() => router.push({ pathname: '/creation/[id]', params: { id: c.id } })} style={({ pressed }) => [S.tile, pressed && { opacity: 0.85 }]}>
          <View style={S.shown} pointerEvents="none"><Shown creation={c} /></View>
          <View style={S.about}>
            <Pixel name={ICONS[c.kind]} size={14} />
            <Text look="strong" style={{ flex: 1 }} numberOfLines={1}>{nameOf(c)}</Text>
            {c.seconds ? <Text look="note">{clock(c.seconds)}</Text> : null}
          </View>
        </Pressable>
      ))}
    </View>
  );
}

const S = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  // An odd one out keeps its size.
  tile: { width: '48.2%', borderWidth: 1, borderColor: C.line, borderRadius: ROUND, backgroundColor: C.white, overflow: 'hidden' },
  shown: { aspectRatio: 1, backgroundColor: C.sand },
  fill: { position: 'absolute', inset: 0, width: '100%', height: '100%' },
  wait: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 12 },
  about: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 10 },
});
