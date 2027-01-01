import { MAX_PROMPT, type CreationKind, type MakeRequest } from '@libertino/contracts';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { Ideas, IDEAS } from '@/components/Ideas';
import { MadeGrid } from '@/components/Made';
import { ModelPicker, Options } from '@/components/Options';
import { Screen } from '@/components/Screen';
import { Button, Card, Pixel, Problem, Text, useTask } from '@/components/ui';
import { useAccount } from '@/lib/account';
import { getQuote } from '@/lib/api';
import { missingFrom, modelFor, quoteFor, requestFor } from '@/lib/form';
import { useStudio } from '@/lib/studio';
import { C, F, ROUND, SIDE } from '@/lib/theme';
import { count, credits, dollars, ICONS, isKind, KINDS, MANY, NAMES } from '@/lib/words';

const HINTS: Record<CreationKind, string> = {
  image: 'A lighthouse at dusk, painted in soft colors…', video: 'A small boat finds its way home at night…',
  voice: 'Type or paste the words to read out loud…', song: 'A cheerful folk song with guitar and hand claps…',
};
const QUOTE_WAIT_MS = 400;
const SHOWN = 6;

// The price of what's in the form right now. Null while it's being looked up.
const usePrice = (request: MakeRequest | null) => {
  const { withToken } = useStudio();
  const key = request ? JSON.stringify(quoteFor(request)) : null;
  const [answer, setAnswer] = useState<{ key: string; credits: number | null; problem: string | null } | null>(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    const timer = setTimeout(() => {
      withToken((t) => getQuote(t, JSON.parse(key) as MakeRequest)).then(
        (q) => live && setAnswer({ key, credits: q.credits, problem: null }),
        (e: unknown) => live && setAnswer({ key, credits: null, problem: e instanceof Error ? e.message : null }),
      );
    }, QUOTE_WAIT_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [key, withToken]);
  return answer?.key === key ? answer : null;
};

export default function Make() {
  const router = useRouter();
  const account = useAccount();
  const params = useLocalSearchParams<{ kind?: string }>();
  const kind: CreationKind = isKind(params.kind) ? params.kind : 'image';
  const { info, models, gallery, failed, forms, setForm, make, upload, refresh } = useStudio();
  const form = forms[kind];
  const model = modelFor(models, kind, form.model, form.picture !== null);
  const request = requestFor(kind, form, model);
  const missing = missingFrom(kind, form, model);
  const signedIn = account.status === 'signed-in';
  // A price needs the picture when the model does, and the words when they set it.
  const priced = signedIn && model && !(model.needsPicture && !form.picture) && (kind !== 'voice' || form.prompt.trim() !== '');
  const price = usePrice(priced ? request : null);
  const making = useTask();
  const adding = useTask();

  const picture = form.picture ? gallery?.creations.find((c) => c.id === form.picture) : null;
  const canStart = (kind === 'image' || kind === 'video') && models.some((m) => m.kind === kind && m.maxPictures > 0);
  const choose = () => adding.run(async () => {
    const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9, preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible });
    if (picked.canceled) return;
    const added = await upload(picked.assets[0].uri);
    setForm(kind, { picture: added.id });
  });

  const short = price?.credits != null && info !== null && price.credits > info.credits;
  const go = () => making.run(async () => {
    const { id } = await make(request);
    if (Platform.OS !== 'web') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    router.push({ pathname: '/creation/[id]', params: { id } });
  });
  const mine = gallery?.creations.filter((c) => c.kind === kind && c.source !== 'upload').slice(0, SHOWN) ?? [];

  return (
    <Screen>
      <View style={S.tabs} accessibilityRole="tablist">
        {KINDS.map((k) => (
          <Pressable key={k} accessibilityRole="tab" accessibilityState={{ selected: k === kind }} onPress={() => router.setParams({ kind: k })} style={[S.tab, k === kind && S.tabOn]}>
            <Pixel name={ICONS[k]} size={16} color={k === kind ? C.ink : C.inkMuted} /><Text look="label" color={k === kind ? C.ink : C.inkMuted}>{NAMES[k]}</Text>
          </Pressable>
        ))}
      </View>
      <View style={S.page}>
        <Card>
          {signedIn ? <ModelPicker kind={kind} models={models} model={model} onPick={(id) => setForm(kind, { model: id })} /> : null}
          {signedIn && failed && models.length === 0 ? <Button tone="line" icon="retry" label="Try again" onPress={() => void refresh()} /> : null}

          {canStart ? (
            picture ? (
              <View style={S.start}>
                {picture.url ? <Image source={picture.url} style={S.thumb} contentFit="cover" /> : null}
                <View style={{ flex: 1 }}><Text look="strong">Starting from your picture</Text><Text look="note">{kind === 'video' ? 'The video opens on it' : 'Say what you’d like to change'}</Text></View>
                <Pressable accessibilityRole="button" accessibilityLabel="Leave the picture out" onPress={() => setForm(kind, { picture: null })} style={S.x}><Pixel name="cross" size={14} /></Pressable>
              </View>
            ) : (
              <Pressable accessibilityRole="button" disabled={adding.busy} onPress={() => void choose()} style={({ pressed }) => [S.start, S.empty, pressed && { backgroundColor: C.sand }]}>
                <View style={S.thumb}><Pixel name="plus" size={18} /></View>
                <View style={{ flex: 1 }}><Text look="strong">{adding.busy ? 'Adding your picture…' : 'Start from a picture'}</Text><Text look="note">Optional</Text></View>
              </Pressable>
            )
          ) : null}
          <Problem>{adding.problem}</Problem>

          <View style={S.box}>
            <TextInput multiline value={form.prompt} onChangeText={(prompt) => setForm(kind, { prompt })} maxLength={MAX_PROMPT[kind]} placeholder={HINTS[kind]} placeholderTextColor={C.inkMuted}
              accessibilityLabel={kind === 'voice' ? 'Words to read' : 'Describe what you’d like'} style={S.prompt} textAlignVertical="top" />
            <View style={S.under}>
              <Text look="note">{count(form.prompt.length)} / {count(MAX_PROMPT[kind])}</Text>
              {form.prompt ? <Text look="note" color={C.ink} accessibilityRole="button" onPress={() => setForm(kind, { prompt: '' })} style={{ textDecorationLine: 'underline' }}>Clear</Text> : null}
            </View>
          </View>

          {model ? <Options model={model} choices={form.choices} onChange={(change) => setForm(kind, { choices: { ...form.choices, ...change } })} /> : null}

          {signedIn ? (
            <>
              <View style={S.price}>
                <Text look="strong">Price</Text>
                {price?.credits != null ? <Text look="note"><Text style={S.cost}>{credits(price.credits)}</Text>  {dollars(price.credits)}</Text> : <Text look="note">{priced && !price ? 'Checking…' : missing ?? '–'}</Text>}
              </View>
              <Problem>{making.problem ?? price?.problem ?? null}</Problem>
              {short ? <Button label="Add credits" icon="spark" onPress={() => router.push('/credits')} />
                : <Button label={making.busy ? 'Starting…' : `Make my ${NAMES[kind].toLowerCase()}`} disabled={making.busy || missing !== null || price?.credits == null} onPress={() => void go()} />}
            </>
          ) : <Button label="Log in to make it" onPress={() => router.push('/login')} />}
        </Card>

        {mine.length > 0 ? <><Text look="heading">Your {MANY[kind]}</Text><MadeGrid list={mine} /></> : null}
        <Text look="heading">Ideas to start from</Text>
        <Ideas list={IDEAS.filter((i) => i.kind === kind).slice(0, SHOWN)} />
      </View>
    </Screen>
  );
}

const S = StyleSheet.create({
  tabs: { flexDirection: 'row', paddingHorizontal: SIDE - 8, borderBottomWidth: 1, borderColor: C.line },
  tab: { flex: 1, minHeight: 50, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, borderBottomWidth: 3, borderColor: 'transparent' },
  tabOn: { borderColor: C.yellow },
  page: { gap: 18, padding: SIDE, paddingBottom: 40 },
  start: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 8, borderWidth: 1, borderColor: C.lineStrong, borderRadius: ROUND },
  empty: { borderStyle: 'dashed' },
  thumb: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 4, backgroundColor: C.sand },
  x: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  box: { borderWidth: 1, borderColor: C.lineStrong, borderRadius: ROUND },
  prompt: { minHeight: 146, maxHeight: 260, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 8, fontFamily: F.body, fontSize: 16, lineHeight: 24, color: C.ink, outlineWidth: 0 },
  under: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 14, paddingBottom: 10 },
  price: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 48, paddingHorizontal: 14, borderRadius: ROUND, backgroundColor: C.sand },
  cost: { fontFamily: F.head, fontSize: 18, lineHeight: 24, color: C.ink },
});
