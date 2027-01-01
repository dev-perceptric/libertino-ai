import type { MakeRequest } from '@libertino/contracts';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAskFirst } from '@/components/AskFirst';
import { Composer } from '@/components/Composer';
import { Ideas } from '@/components/Ideas';
import { Menu } from '@/components/Menu';
import { ModelSheet } from '@/components/Options';
import { TurnView } from '@/components/Turn';
import { BIGGEST, Button, MakerLogo, Pixel, Text, useTask } from '@/components/ui';
import { useAccount } from '@/lib/account';
import { getQuote } from '@/lib/api';
import { missingFrom, modelFor, quoteFor, requestFor } from '@/lib/form';
import { useStudio } from '@/lib/studio';
import { C, SIDE } from '@/lib/theme';
import { count, credits } from '@/lib/words';

// The whole app is this chat: pick a model on top, say what you'd like at the bottom, and it shows up in between.

const QUOTE_WAIT_MS = 400;
const GAP = 8;

// The price of what's in the box right now. Null while it's being looked up.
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

export default function Chat() {
  const router = useRouter();
  const account = useAccount();
  const { top, bottom } = useSafeAreaInsets();
  const { info, models, gallery, failed, kind, forms, turns, setForm, begin, send, startOver, upload, refresh } = useStudio();
  const [menu, setMenu] = useState(false);
  const [picking, setPicking] = useState(false);
  const thread = useRef<ScrollViewInstance>(null);
  const form = forms[kind];
  const model = modelFor(models, kind, form.model, form.picture !== null);
  const request = requestFor(kind, form, model);
  const missing = missingFrom(kind, form, model);
  const signedIn = account.status === 'signed-in';
  const written = form.prompt.trim() !== '';
  // A price needs the picture when the model does, and the words when they set it.
  const priced = signedIn && model && !(model.needsPicture && !form.picture) && (kind !== 'voice' || written);
  const price = usePrice(priced ? request : null);
  const first = useAskFirst(model?.maker);
  const sending = useTask();
  const adding = useTask();
  const short = price?.credits != null && info !== null && price.credits > info.credits;
  const canAdd = signedIn && (kind === 'image' || kind === 'video') && models.some((m) => m.kind === kind && m.maxPictures > 0);

  const add = () => adding.run(async () => {
    if (!(await first.agreed())) return;
    const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9, preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible });
    if (picked.canceled) return;
    setForm(kind, { picture: (await upload(picked.assets[0].uri)).id });
  });
  const go = () => {
    if (!signedIn) return router.push('/login');
    if (short) return router.push('/credits');
    if (!model) return;
    Keyboard.dismiss();
    void sending.run(async () => {
      if (!(await first.agreed())) return;
      await send(kind, form, model.id, request);
      if (Platform.OS !== 'web') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    });
  };
  const fresh = () => { startOver(); setPicking(false); };
  const openMenu = () => { Keyboard.dismiss(); setMenu(true); };

  const ready = signedIn ? missing === null && price?.credits != null : written;
  const note = !written && !form.picture ? null
    : !signedIn ? 'Log in to make it. Your words will still be here.'
      : short ? `That’s more than the ${credits(info.credits)} you have. Send opens the page to add more.`
        : written || model?.needsPicture || model?.maxPictures === 0 ? missing : null;
  return (
    <View style={S.all}>
      <KeyboardAvoidingView style={{ flex: 1, paddingTop: top }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={-Math.max(0, bottom - GAP)}>
        <View style={S.top}>
          <Pressable accessibilityRole="button" accessibilityLabel="Menu" onPress={openMenu} style={[S.corner, { alignItems: 'flex-start' }]}><Pixel name="menu" size={22} /></Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={model ? `Model: ${model.name}. Change it` : 'Choose a model'} onPress={() => (signedIn ? setPicking(true) : router.push('/login'))} style={({ pressed }) => [S.model, pressed && { backgroundColor: C.sand }]}>
            {model ? <MakerLogo id={model.id} size={20} /> : null}
            <Text look="label" numberOfLines={1} maxFontSizeMultiplier={BIGGEST} style={{ flexShrink: 1 }}>{model?.name ?? (signedIn && !failed ? 'Loading…' : 'Choose a model')}</Text><Pixel name="down" size={11} color={C.inkMuted} />
          </Pressable>
          {turns.length > 0 ? <Pressable accessibilityRole="button" accessibilityLabel="New chat" onPress={fresh} style={S.corner}><Pixel name="pen" size={20} /></Pressable>
            : account.status === 'loading' ? <View style={S.corner} />
              : <Pressable accessibilityRole="button" accessibilityLabel={signedIn ? `${count(info?.credits ?? 0)} credits. Add more` : undefined} onPress={() => router.push(signedIn ? '/credits' : '/login')} style={[S.corner, S.balance]}>{signedIn ? <><Pixel name="spark" size={13} /><Text look="strong" maxFontSizeMultiplier={BIGGEST}>{info ? count(info.credits) : '…'}</Text></> : <Text look="strong" maxFontSizeMultiplier={BIGGEST}>Log in</Text>}</Pressable>}
        </View>

        {turns.length > 0 ? (
          <ScrollView ref={thread} style={{ flex: 1 }} contentContainerStyle={S.thread} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" onContentSizeChange={() => thread.current?.scrollToEnd({ animated: true })}>
            {turns.map((t) => <TurnView key={t.key} turn={t} />)}
          </ScrollView>
        ) : (
          <Pressable accessible={false} style={S.empty} onPress={Keyboard.dismiss}>
            <Pixel name="mark" size={44} />
            <Text look="title" style={S.ask}>What would you like to make?</Text>
            {signedIn && failed && models.length === 0 ? <><Text>We couldn’t load the models just now.</Text><Button tone="line" icon="retry" label="Try again" onPress={() => void refresh()} /></> : null}
          </Pressable>
        )}

        <View style={{ paddingBottom: Math.max(bottom, GAP) }}>
          {turns.length === 0 && !written && !form.picture ? <Ideas kind={kind} onPick={(prompt) => setForm(kind, { prompt })} /> : null}
          <Composer kind={kind} form={form} model={model} picture={gallery?.creations.find((c) => c.id === form.picture) ?? null} adding={adding.busy} canAdd={canAdd}
            price={written || form.picture ? price?.credits ?? null : null} note={note} problem={sending.problem ?? adding.problem ?? price?.problem ?? null} busy={sending.busy} ready={ready && !adding.busy}
            onKind={(k) => begin(k, {})} onChange={(change) => setForm(kind, change)} onAdd={() => void add()} onSend={go} />
        </View>
      </KeyboardAvoidingView>
      <ModelSheet open={picking} kind={kind} models={models} chosen={model?.id ?? null} onClose={() => setPicking(false)} onPick={(k, id) => begin(k, { model: id })} />
      {first.sheet}
      {menu ? <Menu onClose={() => setMenu(false)} onNew={fresh} /> : null}
    </View>
  );
}

const S = StyleSheet.create({
  all: { flex: 1, backgroundColor: C.paper },
  top: { height: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6, paddingHorizontal: 8 },
  corner: { minWidth: 64, height: 44, justifyContent: 'center', alignItems: 'flex-end', paddingHorizontal: 10 },
  balance: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 5 },
  model: { flexShrink: 1, height: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, borderRadius: 22 },
  thread: { gap: 36, paddingHorizontal: SIDE - 2, paddingTop: 12, paddingBottom: 20 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, paddingHorizontal: SIDE },
  ask: { fontSize: 27, lineHeight: 34, textAlign: 'center' },
});
