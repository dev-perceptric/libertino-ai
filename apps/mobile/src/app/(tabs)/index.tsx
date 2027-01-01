import type { CreationKind } from '@libertino/contracts';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Ideas, IDEAS } from '@/components/Ideas';
import { Screen } from '@/components/Screen';
import { Chip, MakerLogo, Pixel, Text } from '@/components/ui';
import { SCENES } from '@/data/art';
import { useStudio } from '@/lib/studio';
import { C, F, ROUND, SIDE } from '@/lib/theme';
import { KINDS, MANY, NAMES } from '@/lib/words';

const TODAY: Record<CreationKind, { text: string; ask: string }> = {
  image: { text: 'Describe a picture, or start from one of your own and change anything you like.', ask: 'Put a pair of sneakers in a bright studio' },
  video: { text: 'Describe the scene, or start from a picture you already have, and watch it move with sound.', ask: 'A rooster driving along the coast at sunset' },
  voice: { text: 'Paste your script and choose from hundreds of voices to read it.', ask: 'Good evening, night owls. You’re listening to the quiet hour.' },
  song: { text: 'Describe the mood, and add lyrics if you have them. You’ll get a finished song.', ask: 'A sunny little tune for a picnic video' },
};
const SHOWN_MODELS = 10;
const SHOWN_IDEAS = 8;

// A few of every kind, taking turns.
const mixed = Array.from({ length: SHOWN_IDEAS }).flatMap((_, i) => KINDS.flatMap((k) => IDEAS.filter((idea) => idea.kind === k).slice(i, i + 1))).slice(0, SHOWN_IDEAS);

export default function Home() {
  const router = useRouter();
  const { models, setForm } = useStudio();
  const [today, setToday] = useState<CreationKind>('image');
  const [only, setOnly] = useState<CreationKind | null>(null);
  const start = () => {
    setForm(today, { prompt: TODAY[today].ask, picture: null });
    router.navigate({ pathname: '/make', params: { kind: today } });
  };
  const tryModel = (kind: CreationKind, id: string) => {
    setForm(kind, { model: id });
    router.navigate({ pathname: '/make', params: { kind } });
  };
  // The newest models of each kind, taking turns.
  const newest = Array.from({ length: SHOWN_MODELS }).flatMap((_, i) => KINDS.flatMap((k) => models.filter((m) => m.kind === k).slice(i, i + 1))).slice(0, SHOWN_MODELS);
  return (
    <Screen>
      <View style={S.today}>
        <Text style={S.making}>Today I’m making</Text>
        <View style={S.words}>
          {KINDS.map((k) => <Text key={k} accessibilityRole="button" accessibilityState={{ selected: k === today }} onPress={() => setToday(k)} style={[S.word, k === today && { color: C.red }]}>{MANY[k]}</Text>)}
        </View>
      </View>
      <Image source={SCENES[today === 'image' ? 'photo' : today]} style={S.scene} contentFit="cover" />
      <View style={S.night}>
        <Text style={S.say}>{TODAY[today].text}</Text>
        <Pressable accessibilityRole="button" onPress={start} style={({ pressed }) => [S.ask, pressed && { opacity: 0.85 }]}>
          <Text color={C.ink} style={{ flex: 1 }}>“{TODAY[today].ask}”</Text><Pixel name="next" size={18} />
        </Pressable>
      </View>

      <View style={S.part}>
        <Text look="heading" style={S.side}>Start from an idea</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={S.row}>
          <Chip label="All" on={only === null} onPress={() => setOnly(null)} />
          {KINDS.map((k) => <Chip key={k} label={`${NAMES[k]}s`} on={only === k} onPress={() => setOnly(k)} />)}
        </ScrollView>
        <View style={S.side}><Ideas list={only ? IDEAS.filter((i) => i.kind === only) : mixed} /></View>
      </View>

      {newest.length > 0 ? (
        <View style={[S.part, { paddingTop: 0 }]}>
          <Text look="heading" style={S.side}>Models to try</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={S.row}>
            {newest.map((m) => (
              <Pressable key={m.id} accessibilityRole="button" onPress={() => tryModel(m.kind, m.id)} style={({ pressed }) => [S.model, pressed && { backgroundColor: C.sand }]}>
                <MakerLogo id={m.id} size={28} />
                <Text look="label" numberOfLines={2} style={{ minHeight: 46 }}>{m.name}</Text>
                <Text look="note">{NAMES[m.kind]}{m.from ? `, from ${m.from}` : ''}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}
    </Screen>
  );
}

const S = StyleSheet.create({
  today: { paddingHorizontal: SIDE, paddingTop: 24, paddingBottom: 20, backgroundColor: C.sand, gap: 4 },
  making: { fontFamily: F.headPlain, fontSize: 27, lineHeight: 34, letterSpacing: -0.5, color: C.inkSoft },
  words: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16 },
  word: { fontFamily: F.head, fontSize: 36, lineHeight: 44, letterSpacing: -1.2, color: C.faint },
  scene: { width: '100%', aspectRatio: 176 / 150 },
  night: { gap: 18, paddingHorizontal: SIDE, paddingTop: 20, paddingBottom: 24, backgroundColor: C.night },
  say: { fontFamily: F.headPlain, fontSize: 19, lineHeight: 26, color: C.white },
  ask: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 14, borderRadius: ROUND, backgroundColor: C.white },
  part: { gap: 14, paddingVertical: 30 },
  side: { paddingHorizontal: SIDE },
  row: { gap: 8, paddingHorizontal: SIDE },
  model: { width: 150, gap: 10, padding: 14, borderWidth: 1, borderColor: C.line, borderRadius: ROUND, backgroundColor: C.white },
});
