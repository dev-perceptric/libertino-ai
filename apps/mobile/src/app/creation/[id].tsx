import type { Creation } from '@libertino/contracts';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { Image } from 'expo-image';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Button, Pixel, Problem, Text, useTask } from '@/components/ui';
import { SCENES } from '@/data/art';
import { SUPPORT_EMAIL } from '@/lib/links';
import { useStudio } from '@/lib/studio';
import { C, ROUND, SIDE } from '@/lib/theme';
import { clock, day, nameOf, priceOf } from '@/lib/words';

const shapeOf = (c: Creation) => (c.width && c.height ? c.width / c.height : 1);

function Video({ creation, url }: { creation: Creation; url: string }) {
  const player = useVideoPlayer(url, (p) => { p.loop = true; if (Platform.OS !== 'web') p.play(); });
  return <VideoView player={player} style={[S.media, { aspectRatio: shapeOf(creation) }]} nativeControls contentFit="contain" />;
}

function Sound({ creation, url }: { creation: Creation; url: string }) {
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
      <Image source={SCENES[creation.kind]} style={[S.media, { aspectRatio: 176 / 150 }]} contentFit="cover" />
      <View style={S.player}>
        <Pressable accessibilityRole="button" accessibilityLabel={now.playing ? 'Pause' : 'Play'} onPress={() => void toggle()} style={S.play}><Pixel name={now.playing ? 'pause' : 'play'} size={20} /></Pressable>
        <View style={S.track}><View style={[S.played, { width: `${length ? Math.min(100, (now.currentTime / length) * 100) : 0}%` }]} /></View>
        <Text look="note" color={C.white}>{clock(now.currentTime)} / {clock(length)}</Text>
      </View>
    </View>
  );
}

function Shown({ creation }: { creation: Creation }) {
  const { kind, status, url } = creation;
  if (status === 'working') return <View style={S.wait}><ActivityIndicator color={C.ink} /><Text style={{ textAlign: 'center' }}>We’re making this now. You can leave this page, and it’ll be in your gallery.</Text></View>;
  if (status === 'failed' || !url) return <View style={S.wait}><Pixel name="warn" size={32} /><Text style={{ textAlign: 'center' }}>{creation.problem}</Text></View>;
  if (kind === 'image') return <Image source={url} style={[S.media, { aspectRatio: shapeOf(creation) }]} contentFit="contain" accessibilityLabel={nameOf(creation)} />;
  return kind === 'video' ? <Video creation={creation} url={url} /> : <Sound creation={creation} url={url} />;
}

export default function One() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { gallery, models, nameFor, remove, setForm } = useStudio();
  const creation = gallery?.creations.find((c) => c.id === id);
  const [asking, setAsking] = useState(false);
  const saving = useTask();
  const removing = useTask();
  if (!creation) return <View style={S.wait}>{gallery ? <Text>This one isn’t here anymore.</Text> : <ActivityIndicator color={C.ink} />}</View>;

  const { url } = creation;
  const share = (from: string) => saving.run(async () => {
    if (Platform.OS === 'web') return Linking.openURL(`${from}?download`);
    const file = await File.downloadFileAsync(from, Paths.cache, { idempotent: true });
    await Sharing.shareAsync(file.uri);
  });
  const startFrom = (kind: 'image' | 'video') => {
    setForm(kind, { picture: creation.id, model: null });
    router.navigate({ pathname: '/make', params: { kind } });
  };
  const animates = models.some((m) => m.kind === 'video' && m.maxPictures > 0);
  const report = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('A problem with something I made')}&body=${encodeURIComponent(`Creation ${creation.id}\n\n`)}`;
  return (
    <ScrollView contentContainerStyle={S.page}>
      <Stack.Screen options={{ title: nameOf(creation) }} />
      <Shown creation={creation} />
      <View style={S.about}>
        <View style={{ gap: 2 }}>
          <Text look="heading">{nameFor(creation.model) ?? nameOf(creation)}</Text>
          <Text look="note">{[priceOf(creation), creation.width ? `${creation.width} × ${creation.height}` : null, creation.seconds ? clock(creation.seconds) : null].filter(Boolean).join(', ')}</Text>
          {url ? <Text look="note">Kept until {day(creation.expiresAt)}</Text> : null}
        </View>
        <Problem>{saving.problem ?? removing.problem}</Problem>
        {url ? <Button label={saving.busy ? 'Getting it ready…' : 'Save or share'} icon="download" disabled={saving.busy} onPress={() => void share(url)} /> : null}
        {url && (creation.kind === 'image' || creation.kind === 'video') ? <Button tone="line" label="Post it" icon="talk" onPress={() => router.push({ pathname: '/post', params: { creation: creation.id } })} /> : null}
        {url && creation.kind === 'image' ? (
          <View style={S.two}>
            {animates ? <Button tone="line" label="Make it move" icon="play" style={S.half} onPress={() => startFrom('video')} /> : null}
            <Button tone="line" label="Change it" icon="pen" style={S.half} onPress={() => startFrom('image')} />
          </View>
        ) : null}
        {creation.status === 'working' ? null : asking ? (
          <View style={S.two}>
            <Button tone="danger" label="Delete for good" style={S.half} disabled={removing.busy} onPress={() => void removing.run(async () => { await remove(creation.id); router.back(); })} />
            <Button tone="line" label="Keep it" style={S.half} onPress={() => setAsking(false)} />
          </View>
        ) : <Button tone="line" label="Delete" icon="trash" onPress={() => setAsking(true)} />}
        <Text look="note" accessibilityRole="link" style={S.report} onPress={() => void Linking.openURL(report)}>Report a problem with this</Text>
      </View>
    </ScrollView>
  );
}

const S = StyleSheet.create({
  page: { paddingBottom: 48 },
  media: { width: '100%', maxHeight: 560, backgroundColor: C.sand },
  wait: { minHeight: 300, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 32, backgroundColor: C.sand },
  player: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: SIDE, backgroundColor: C.night },
  play: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: ROUND, backgroundColor: C.white },
  track: { flex: 1, height: 4, backgroundColor: '#3a3d57' },
  played: { height: 4, backgroundColor: C.yellow },
  about: { gap: 14, padding: SIDE },
  two: { flexDirection: 'row', gap: 10 },
  half: { flex: 1, paddingHorizontal: 8 },
  report: { paddingVertical: 12, textAlign: 'center', textDecorationLine: 'underline' },
});
