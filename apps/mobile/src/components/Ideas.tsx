import type { CreationKind } from '@libertino/contracts';
import { Image } from 'expo-image';
import { Pressable, ScrollView, StyleSheet } from 'react-native';
import { IDEA_PICTURES, SCENES } from '@/data/art';
import ideas from '@/data/ideas.json';
import { C, SIDE } from '@/lib/theme';
import { isKind } from '@/lib/words';
import { Text } from './ui';

type Idea = { id: string; kind: CreationKind; title: string; prompt: string };
const IDEAS: Idea[] = ideas.flatMap((i) => (isKind(i.kind) ? [{ ...i, kind: i.kind }] : []));
const SHOWN = 8;

// A voice or a song has nothing to show, so each gets a scene.
const SCENE_FOR: Record<string, string> = {
  'whispered-story': 'film', 'acid-jazz': 'song', 'birthday-song': 'cake', lullaby: 'whale', synthwave: 'city', 'indie-pop': 'beach', '1950s-ballad': 'guitar', 'cafe-piano-music': 'cup', 'podcast-intro': 'voice', 'trailer-music': 'rocket',
};

// Real examples from the guides, in a row above the box. A tap puts the words in it, ready to change.
export function Ideas({ kind, onPick }: { kind: CreationKind; onPick: (prompt: string) => void }) {
  return (
    <ScrollView key={kind} horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }} contentContainerStyle={S.row}>
      {IDEAS.filter((i) => i.kind === kind).slice(0, SHOWN).map((idea) => (
        <Pressable key={idea.id} accessibilityRole="button" accessibilityLabel={`Idea: ${idea.title}`} onPress={() => onPick(idea.prompt)} style={({ pressed }) => [S.idea, pressed && { backgroundColor: C.sand }]}>
          <Image source={IDEA_PICTURES[idea.id] ?? SCENES[SCENE_FOR[idea.id] ?? idea.kind]} style={S.picture} contentFit="cover" />
          <Text look="strong" numberOfLines={2} style={{ flexShrink: 1 }}>{idea.title}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const S = StyleSheet.create({
  row: { gap: 8, paddingHorizontal: SIDE - 6, paddingBottom: 10 },
  idea: { width: 196, flexDirection: 'row', alignItems: 'center', gap: 10, padding: 8, borderWidth: 1, borderColor: C.line, borderRadius: 16, backgroundColor: C.white },
  picture: { width: 44, height: 44, borderRadius: 10, backgroundColor: C.sand },
});
