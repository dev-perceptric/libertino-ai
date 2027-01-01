import { MAX_PROMPT, type Creation, type CreationKind, type StudioModelInfo } from '@libertino/contracts';
import { Image } from 'expo-image';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { choicesIn, type Form } from '@/lib/form';
import { C, F, SIDE } from '@/lib/theme';
import { count, credits, ICONS, KINDS, NAMES } from '@/lib/words';
import { Options } from './Options';
import { Row, Sheet } from './Sheet';
import { BIGGEST, Pixel, Problem, Text } from './ui';

// The box at the bottom of the chat: the words, a picture to start from, and what it will cost.

const HINTS: Record<CreationKind, string> = { image: 'Describe a picture', video: 'Describe a video', voice: 'Type the words to read aloud', song: 'Describe a song' };
const ABOUT: Record<CreationKind, string> = { image: 'From your words, or from a picture of yours', video: 'A short clip, often with sound', voice: 'Your words, read out loud', song: 'A whole song in the style you describe' };

type Props = {
  kind: CreationKind; form: Form; model: StudioModelInfo | null;
  // The picture the form starts from, once the gallery has it.
  picture: Creation | null; adding: boolean; canAdd: boolean;
  price: number | null; note: string | null; problem: string | null; busy: boolean; ready: boolean;
  onKind: (kind: CreationKind) => void; onChange: (change: Partial<Form>) => void; onAdd: () => void; onSend: () => void;
};

const Pill = ({ icon, label, name, onPress }: { icon?: string; label: string; name: string; onPress: () => void }) => (
  <Pressable accessibilityRole="button" accessibilityLabel={name} onPress={onPress} hitSlop={4} style={({ pressed }) => [S.pill, pressed && { backgroundColor: C.sandDeep }]}>
    {icon ? <Pixel name={icon} size={14} /> : null}<Text look="strong" numberOfLines={1} maxFontSizeMultiplier={BIGGEST} style={{ flexShrink: 1 }}>{label}</Text><Pixel name="down" size={9} color={C.inkMuted} />
  </Pressable>
);

export function Composer({ kind, form, model, picture, adding, canAdd, price, note, problem, busy, ready, onKind, onChange, onAdd, onSend }: Props) {
  const [sheet, setSheet] = useState<'kind' | 'options' | null>(null);
  const close = () => setSheet(null);
  const choices = model ? choicesIn(model, form.choices) : null;
  return (
    <View style={S.around}>
      <Problem>{problem}</Problem>
      <View style={S.box}>
        {form.picture || adding ? (
          <View style={S.picture}>
            {picture?.url ? <Image source={picture.url} style={S.thumb} contentFit="cover" accessibilityLabel="The picture to start from" /> : <View style={S.thumb}><ActivityIndicator color={C.ink} /></View>}
            {form.picture ? <Pressable accessibilityRole="button" accessibilityLabel="Leave the picture out" hitSlop={12} onPress={() => onChange({ picture: null })} style={S.x}><Pixel name="cross" size={9} color={C.white} /></Pressable> : null}
          </View>
        ) : null}
        <TextInput multiline value={form.prompt} onChangeText={(prompt) => onChange({ prompt })} maxLength={MAX_PROMPT[kind]} accessibilityLabel={HINTS[kind]} style={S.words}
          placeholder={form.picture ? (kind === 'video' ? 'What should happen?' : 'What should change?') : HINTS[kind]} placeholderTextColor={C.inkMuted} />
        <View style={S.tools}>
          {canAdd ? <Pressable accessibilityRole="button" accessibilityLabel="Start from a picture" disabled={adding} hitSlop={4} onPress={onAdd} style={({ pressed }) => [S.round, S.add, pressed && { backgroundColor: C.sandDeep }]}><Pixel name="plus" size={15} /></Pressable> : null}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={S.pills}>
            <Pill icon={ICONS[kind]} label={NAMES[kind]} name={`Making: ${NAMES[kind]}. Change it`} onPress={() => setSheet('kind')} />
            {choices ? <Pill label={choices} name={`Options: ${choices}`} onPress={() => setSheet('options')} /> : null}
          </ScrollView>
          {price !== null ? <View accessible accessibilityLabel={`Price: ${credits(price)}`} style={S.price}><Pixel name="spark" size={12} /><Text look="strong" maxFontSizeMultiplier={BIGGEST}>{count(price)}</Text></View> : null}
          <Pressable accessibilityRole="button" accessibilityLabel={price === null ? 'Send' : `Send, for ${credits(price)}`} accessibilityState={{ disabled: !ready || busy, busy }} disabled={!ready || busy} hitSlop={4} onPress={onSend} style={[S.round, { backgroundColor: ready || busy ? C.ink : C.faint }]}>
            {busy ? <ActivityIndicator size="small" color={C.white} /> : <Pixel name="up" size={17} color={C.white} />}
          </Pressable>
        </View>
      </View>
      {note ? <Text look="note" style={{ textAlign: 'center' }}>{note}</Text> : null}

      <Sheet title="What would you like to make?" open={sheet === 'kind'} onClose={close}>
        {KINDS.map((k) => <Row key={k} title={NAMES[k]} note={ABOUT[k]} on={k === kind} left={<Pixel name={ICONS[k]} />} onPress={() => { onKind(k); close(); }} />)}
      </Sheet>
      <Sheet title="Options" open={sheet === 'options'} onClose={close}>
        {model ? <Options model={model} choices={form.choices} onChange={(change) => onChange({ choices: { ...form.choices, ...change } })} /> : null}
      </Sheet>
    </View>
  );
}

const S = StyleSheet.create({
  around: { gap: 8, paddingHorizontal: SIDE - 6, paddingTop: 4 },
  box: { gap: 6, padding: 8, borderWidth: 1, borderColor: C.lineStrong, borderRadius: 26, backgroundColor: C.white },
  picture: { alignSelf: 'flex-start', marginLeft: 4, marginTop: 4 },
  thumb: { width: 64, height: 64, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: C.sand },
  x: { position: 'absolute', top: -6, right: -6, width: 24, height: 24, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: C.ink },
  words: { minHeight: 40, maxHeight: 168, paddingHorizontal: 10, paddingTop: 8, paddingBottom: 8, fontFamily: F.body, fontSize: 17, lineHeight: 24, color: C.ink, outlineWidth: 0 },
  tools: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  round: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 19 },
  add: { backgroundColor: C.sand },
  price: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  pills: { gap: 6, alignItems: 'center' },
  pill: { maxWidth: 190, height: 38, flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 12, borderRadius: 19, backgroundColor: C.sand },
});
