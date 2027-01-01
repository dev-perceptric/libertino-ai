import type { Creation } from '@libertino/contracts';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';
import { SCENES } from '@/data/art';
import { C } from '@/lib/theme';
import { clock, nameOf } from '@/lib/words';
import { Pixel, Text } from './ui';

// A finished creation, ready to look at or listen to. The chat and the creation's own page share it.

const shapeOf = (c: Creation) => (c.width && c.height ? c.width / c.height : 1);

function Video({ creation, url, start }: { creation: Creation; url: string; start: boolean }) {
  const player = useVideoPlayer(url, (p) => { p.loop = true; if (start && Platform.OS !== 'web') p.play(); });
  return <VideoView player={player} style={[S.media, { aspectRatio: shapeOf(creation) }]} nativeControls contentFit="contain" />;
}

function Sound({ creation, url, scene }: { creation: Creation; url: string; scene: boolean }) {
  const player = useAudioPlayer(url);
  const now = useAudioPlayerStatus(player);
  const length = now.duration || creation.seconds || 0;
  const toggle = async () => {
    if (now.playing) return player.pause();
    if (now.didJustFinish || (length > 0 && now.currentTime >= length)) await player.seekTo(0);
    player.play();
  };
  return (
    <View>
      {scene ? <Image source={SCENES[creation.kind]} style={[S.media, { aspectRatio: 176 / 150 }]} contentFit="cover" /> : null}
      <View style={S.player}>
        <Pressable accessibilityRole="button" accessibilityLabel={now.playing ? 'Pause' : 'Play'} onPress={() => void toggle()} style={S.play}><Pixel name={now.playing ? 'pause' : 'play'} size={18} /></Pressable>
        <View style={S.track}><View style={[S.played, { width: `${length ? Math.min(100, (now.currentTime / length) * 100) : 0}%` }]} /></View>
        <Text look="note" color={C.white}>{clock(now.currentTime)} / {clock(length)}</Text>
      </View>
    </View>
  );
}

// `full` is the creation's own page: a video starts by itself there, and a sound gets its scene.
export function Media({ creation, full = false }: { creation: Creation; full?: boolean }) {
  const { kind, status, url } = creation;
  if (status === 'working') return <View style={S.wait}><ActivityIndicator color={C.ink} /><Text style={{ textAlign: 'center' }}>We’re making this now. You can leave, and it’ll be in your gallery.</Text></View>;
  if (status === 'failed' || !url) return <View style={S.wait}><Pixel name="warn" size={28} /><Text style={{ textAlign: 'center' }}>{creation.problem}</Text></View>;
  if (kind === 'image') return <Image source={url} style={[S.media, { aspectRatio: shapeOf(creation) }]} contentFit="contain" accessibilityLabel={nameOf(creation)} />;
  return kind === 'video' ? <Video creation={creation} url={url} start={full} /> : <Sound creation={creation} url={url} scene={full} />;
}

const S = StyleSheet.create({
  media: { width: '100%', maxHeight: 560, backgroundColor: C.sand },
  wait: { minHeight: 190, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 28, backgroundColor: C.sand },
  player: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14, backgroundColor: C.night },
  play: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22, backgroundColor: C.white },
  track: { flex: 1, height: 4, backgroundColor: '#3a3d57' },
  played: { height: 4, backgroundColor: C.yellow },
});
