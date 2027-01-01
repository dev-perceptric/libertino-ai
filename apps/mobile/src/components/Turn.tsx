import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { share } from '@/lib/share';
import { useStudio, type Turn } from '@/lib/studio';
import { C } from '@/lib/theme';
import { priceOf } from '@/lib/words';
import { Media } from './Media';
import { BIGGEST, MakerLogo, Pixel, Problem, Text, useTask } from './ui';

// One thing someone asked for, and what came of it.

function Act({ icon, label, disabled, onPress }: { icon: string; label: string; disabled?: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} hitSlop={{ top: 4, bottom: 4 }} style={({ pressed }) => [S.act, pressed && { backgroundColor: C.sandDeep }]}><Pixel name={icon} size={13} /><Text look="strong" maxFontSizeMultiplier={BIGGEST}>{label}</Text></Pressable>;
}

export function TurnView({ turn }: { turn: Turn }) {
  const router = useRouter();
  const { gallery, models, nameFor, begin } = useStudio();
  const sharing = useTask();
  const { kind, form } = turn;
  const creation = gallery?.creations.find((c) => c.id === turn.creationId);
  const from = gallery?.creations.find((c) => c.id === form.picture);
  const open = () => creation && router.push({ pathname: '/creation/[id]', params: { id: creation.id } });
  const url = creation?.url;
  const model = creation?.model ?? turn.model;
  const animates = models.some((m) => m.kind === 'video' && m.maxPictures > 0);
  return (
    <View style={S.turn}>
      <View style={S.mine}>
        {from?.url ? <Image source={from.url} style={S.from} contentFit="cover" accessibilityLabel="The picture it starts from" /> : null}
        <View style={S.bubble}><Text color={C.ink} selectable>{form.prompt}</Text></View>
      </View>
      <View style={S.who}><MakerLogo id={model} size={20} /><Text look="strong" style={{ flexShrink: 1 }} numberOfLines={1}>{nameFor(model)}</Text>{creation && creation.status !== 'working' ? <Text look="note">{priceOf(creation)}</Text> : null}</View>
      {creation ? (
        creation.kind === 'image' && url
          ? <Pressable accessibilityRole="imagebutton" accessibilityLabel="Your picture. Open it" onPress={open} style={S.media}><Media creation={creation} /></Pressable>
          : <View style={S.media}><Media creation={creation} /></View>
      ) : <Text look="note">{turn.creationId ? 'This one isn’t here anymore.' : 'Sending…'}</Text>}
      <Problem>{sharing.problem}</Problem>
      {creation && creation.status !== 'working' ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={S.acts} contentContainerStyle={S.actRow}>
          {url ? <Act icon="download" label={sharing.busy ? 'One moment…' : 'Save'} disabled={sharing.busy} onPress={() => void sharing.run(() => share(url))} /> : null}
          {url && kind === 'image' ? <Act icon="pen" label="Change it" onPress={() => begin('image', { picture: creation.id, model: null })} /> : null}
          {url && kind === 'image' && animates ? <Act icon="play" label="Make it move" onPress={() => begin('video', { picture: creation.id, model: null })} /> : null}
          {url && (kind === 'image' || kind === 'video') ? <Act icon="talk" label="Post" onPress={() => router.push({ pathname: '/post', params: { creation: creation.id } })} /> : null}
          <Act icon="retry" label="Use again" onPress={() => begin(kind, form)} />
          {url ? <Act icon="more" label="More" onPress={open} /> : null}
        </ScrollView>
      ) : null}
    </View>
  );
}

const S = StyleSheet.create({
  turn: { gap: 12 },
  mine: { alignItems: 'flex-end', gap: 8, paddingLeft: 48 },
  from: { width: 96, height: 96, borderRadius: 14, backgroundColor: C.sand },
  bubble: { paddingHorizontal: 16, paddingVertical: 11, borderRadius: 20, backgroundColor: C.sandDeep },
  who: { flexDirection: 'row', alignItems: 'center', gap: 9, marginTop: 6 },
  media: { borderRadius: 16, overflow: 'hidden' },
  acts: { marginHorizontal: -16, flexGrow: 0 },
  actRow: { gap: 6, paddingHorizontal: 16 },
  act: { height: 38, flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 12, borderRadius: 19, backgroundColor: C.sand },
});
