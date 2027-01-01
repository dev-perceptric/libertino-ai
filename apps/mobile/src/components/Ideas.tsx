import type { CreationKind } from '@libertino/contracts';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { IDEA_PICTURES, SCENES } from '@/data/art';
import ideas from '@/data/ideas.json';
import { useStudio } from '@/lib/studio';
import { C, ROUND } from '@/lib/theme';
import { ICONS, isKind, NAMES } from '@/lib/words';
import { Pixel, Text } from './ui';

type Idea = { id: string; kind: CreationKind; title: string; prompt: string };
export const IDEAS: Idea[] = ideas.flatMap((i) => (isKind(i.kind) ? [{ ...i, kind: i.kind }] : []));

// A voice or a song has nothing to show, so each gets a scene.
const SCENE_FOR: Record<string, string> = {
  'whispered-story': 'film', 'acid-jazz': 'song', 'birthday-song': 'cake', lullaby: 'whale', synthwave: 'city', 'indie-pop': 'beach', '1950s-ballad': 'guitar', 'cafe-piano-music': 'cup', 'podcast-intro': 'voice', 'trailer-music': 'rocket',
};

// Real examples from the guides. A tap puts the words in the form, ready to change.
export function Ideas({ list }: { list: Idea[] }) {
  const router = useRouter();
  const { setForm } = useStudio();
  const use = (idea: Idea) => {
    setForm(idea.kind, { prompt: idea.prompt, picture: null });
    router.navigate({ pathname: '/make', params: { kind: idea.kind } });
  };
  return (
    <View style={S.grid}>
      {list.map((idea) => (
        <Pressable key={idea.id} accessibilityRole="button" accessibilityLabel={`${idea.title}, ${NAMES[idea.kind].toLowerCase()} idea`} onPress={() => use(idea)} style={({ pressed }) => [S.idea, pressed && { opacity: 0.85 }]}>
          <Image source={IDEA_PICTURES[idea.id] ?? SCENES[SCENE_FOR[idea.id] ?? idea.kind]} style={S.picture} contentFit="cover" />
          <View style={S.badge}><Pixel name={ICONS[idea.kind]} size={13} /><Text look="note" color={C.ink}>{NAMES[idea.kind]}</Text></View>
          <Text look="strong" numberOfLines={2} style={S.title}>{idea.title}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const S = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  idea: { width: '48%', flexGrow: 1, borderWidth: 1, borderColor: C.line, borderRadius: ROUND, backgroundColor: C.white, overflow: 'hidden' },
  picture: { width: '100%', aspectRatio: 1, backgroundColor: C.sand },
  badge: { position: 'absolute', top: 8, left: 8, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 4, backgroundColor: C.paper },
  title: { minHeight: 64, paddingHorizontal: 12, paddingVertical: 11 },
});
