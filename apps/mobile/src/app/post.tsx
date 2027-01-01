import { MAX_POST_CAPTION, MAX_POST_FILES, MAX_POST_TITLE, NETWORKS, type Creation } from '@libertino/contracts';
import { randomUUID } from 'expo-crypto';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useAskFirst } from '@/components/AskFirst';
import { Row } from '@/components/Sheet';
import { Still } from '@/components/Made';
import { Button, Card, Chip, NetworkLogo, Pixel, Problem, Text, useTask } from '@/components/ui';
import { When } from '@/components/When';
import { sendPost } from '@/lib/api';
import { canPost, hintFor, missingFrom, placesOf, takesTitle, type Draft } from '@/lib/post';
import { useSocial } from '@/lib/social';
import { useStudio } from '@/lib/studio';
import { C, F, ROUND, SIDE } from '@/lib/theme';
import { count, moment, nameOf } from '@/lib/words';

const HOUR_MS = 3_600_000;
const MOST_DAYS_AHEAD = 90;
const inOneHour = () => new Date(Math.ceil((Date.now() + HOUR_MS) / HOUR_MS) * HOUR_MS);

// The times a post can wait for. Files are deleted after a while, and the post has to go out before that.
const limitsFor = (media: Creation[]) => {
  const last = Math.min(Date.now() + MOST_DAYS_AHEAD * 24 * HOUR_MS, ...media.map((c) => Date.parse(c.expiresAt) - 2 * HOUR_MS));
  return { from: new Date(), until: new Date(last) };
};

function Tile({ creation, place, onPress }: { creation: Creation; place: number; onPress: () => void }) {
  const on = place >= 0;
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={nameOf(creation)} onPress={onPress} style={[S.tile, on && S.tileOn]}>
      <View style={S.fill} pointerEvents="none">{creation.kind === 'video' ? <Still url={creation.url!} /> : <Image source={creation.url} style={S.fill} contentFit="cover" />}</View>
      {on ? <View style={S.number}><Text look="strong" color={C.white}>{place + 1}</Text></View> : null}
    </Pressable>
  );
}

export default function NewPost() {
  const router = useRouter();
  const { creation } = useLocalSearchParams<{ creation?: string }>();
  const { gallery, upload, withToken } = useStudio();
  const { social, failed, refresh } = useSocial();
  const [draft, setDraft] = useState<Draft>({ caption: '', accounts: [], creations: creation ? [creation] : [], title: '', at: null });
  const [checking, setChecking] = useState(false);
  const adding = useTask();
  const sending = useTask();
  const first = useAskFirst();
  // The same post keeps its id, so trying again after a lost connection never posts it twice.
  const attempt = useRef<{ post: string; id: string } | null>(null);
  const change = (more: Partial<Draft>) => { setChecking(false); setDraft((old) => ({ ...old, ...more })); };

  if (!social) return <View style={S.wait}>{failed ? <><Text>We couldn’t load your social pages just now.</Text><Button tone="line" label="Try again" onPress={() => void refresh()} /></> : <ActivityIndicator color={C.ink} />}</View>;
  if (!social.plan || !social.accounts?.length) {
    return (
      <View style={S.wait}>
        <Pixel name="talk" size={32} />
        <Text style={{ textAlign: 'center' }}>{social.plan ? 'Connect an account first, and then you can post to it.' : 'Posting is part of the Creator and Agency plans, and this account doesn’t have one yet.'}</Text>
        {social.plan ? <Button label="Connect an account" onPress={() => router.navigate('/social')} /> : <Button tone="line" label="Go back" onPress={() => router.back()} />}
      </View>
    );
  }

  const { accounts } = social;
  const all = gallery?.creations.filter(canPost) ?? [];
  const media = draft.creations.flatMap((id) => all.find((c) => c.id === id) ?? []);
  const places = placesOf(draft, accounts);
  const missing = missingFrom(draft, accounts, media);
  const limits = limitsFor(media);
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  const add = () => adding.run(async () => {
    if (!(await first.agreed())) return;
    const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images', 'videos'], quality: 0.9, preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible });
    if (picked.canceled) return;
    const { id } = await upload(picked.assets[0].uri);
    setChecking(false);
    setDraft((old) => ({ ...old, creations: [...old.creations, id] }));
  });
  const send = () => sending.run(async () => {
    if (!(await first.agreed())) return;
    const order = {
      caption: draft.caption.trim(), accounts: places.map((p) => p.id), creations: media.map((c) => c.id),
      ...(draft.title.trim() && takesTitle(places) ? { title: draft.title.trim() } : {}), ...(draft.at ? { at: draft.at.toISOString() } : {}),
    };
    const post = JSON.stringify(order);
    if (attempt.current?.post !== post) attempt.current = { post, id: randomUUID() };
    const { id } = attempt.current;
    await withToken((t) => sendPost(t, { id, ...order }));
    router.dismissTo('/social');
  });

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={100}>
      <ScrollView contentContainerStyle={S.page} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
        <View style={S.part}>
          <Text look="heading">Pictures and videos</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={S.wide} contentContainerStyle={S.tiles}>
            <Pressable accessibilityRole="button" accessibilityLabel="Add from your phone" disabled={adding.busy || media.length >= MAX_POST_FILES} onPress={() => void add()} style={[S.tile, S.add]}>
              {adding.busy ? <ActivityIndicator color={C.ink} /> : <Pixel name="plus" />}
              <Text look="note">Your own</Text>
            </Pressable>
            {all.map((c) => <Tile key={c.id} creation={c} place={draft.creations.indexOf(c.id)} onPress={() => { if (draft.creations.includes(c.id) || media.length < MAX_POST_FILES) change({ creations: toggle(draft.creations, c.id) }); }} />)}
          </ScrollView>
          <Problem>{adding.problem}</Problem>
        </View>

        <View style={S.part}>
          <Text look="heading">Words</Text>
          <TextInput multiline accessibilityLabel="Words of the post" placeholder="Write a caption" placeholderTextColor={C.inkMuted} maxLength={MAX_POST_CAPTION} value={draft.caption} onChangeText={(caption) => change({ caption })} style={[S.input, S.caption]} textAlignVertical="top" />
          {takesTitle(places) ? <TextInput accessibilityLabel="Title" placeholder="Title for YouTube, Pinterest or TikTok" placeholderTextColor={C.inkMuted} maxLength={MAX_POST_TITLE} value={draft.title} onChangeText={(title) => change({ title })} style={S.input} /> : null}
          <Text look="note">{hintFor(draft, accounts) ?? `${count(draft.caption.length)} letters`}</Text>
        </View>

        <View style={S.part}>
          <Text look="heading">Where</Text>
          <View style={[S.wide, S.list]}>
            {accounts.map((a) => <Row key={a.id} title={a.name || NETWORKS[a.network]} note={NETWORKS[a.network]} left={<NetworkLogo network={a.network} />} on={draft.accounts.includes(a.id)} onPress={() => change({ accounts: toggle(draft.accounts, a.id) })} />)}
          </View>
        </View>

        <View style={S.part}>
          <Text look="heading">When</Text>
          <View style={S.chips}>
            <Chip label="Now" on={!draft.at} onPress={() => change({ at: null })} />
            <Chip label="Later" on={draft.at !== null} onPress={() => { if (!draft.at) change({ at: inOneHour() }); }} />
          </View>
          {draft.at ? <When value={draft.at} from={limits.from} until={limits.until} onChange={(at) => change({ at })} /> : null}
        </View>

        {checking ? (
          <Card>
            <Text look="label">{draft.at ? `Schedule this for ${moment(draft.at)}?` : 'Post this now?'}</Text>
            <Text>It goes to {places.map((p) => `${NETWORKS[p.network]}${p.name ? ` (${p.name})` : ''}`).join(', ')}, where other people can see it. {draft.at ? 'You can change or cancel it until then.' : 'To take it down later, you’d delete it on the network itself.'}</Text>
            <Problem>{sending.problem}</Problem>
            <Button label={sending.busy ? 'Sending…' : draft.at ? 'Yes, schedule it' : 'Yes, post it'} disabled={sending.busy} onPress={() => void send()} />
            <Button tone="line" label="Keep editing" disabled={sending.busy} onPress={() => setChecking(false)} />
          </Card>
        ) : (
          <View style={S.part}>
            {missing ? <Text look="note">{missing}</Text> : null}
            <Button label={draft.at ? 'Schedule' : 'Post'} disabled={missing !== null || adding.busy} onPress={() => setChecking(true)} />
          </View>
        )}
      </ScrollView>
      {first.sheet}
    </KeyboardAvoidingView>
  );
}

const TILE = 104;
const S = StyleSheet.create({
  page: { gap: 28, padding: SIDE, paddingBottom: 60 },
  part: { gap: 12 },
  wait: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18, padding: 32 },
  wide: { marginHorizontal: -SIDE },
  list: { borderTopWidth: 1, borderColor: C.line },
  tiles: { gap: 10, paddingHorizontal: SIDE },
  tile: { width: TILE, height: TILE, borderRadius: ROUND, overflow: 'hidden', borderWidth: 3, borderColor: 'transparent', backgroundColor: C.sand },
  tileOn: { borderColor: C.blue },
  add: { alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1, borderColor: C.lineStrong, backgroundColor: C.white },
  fill: { position: 'absolute', inset: 0, width: '100%', height: '100%' },
  number: { position: 'absolute', top: 6, right: 6, minWidth: 24, height: 24, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: C.blue },
  input: { minHeight: 50, paddingHorizontal: 14, borderWidth: 1, borderColor: C.lineStrong, borderRadius: ROUND, backgroundColor: C.white, fontFamily: F.body, fontSize: 16, color: C.ink },
  caption: { minHeight: 130, paddingTop: 12, paddingBottom: 12, lineHeight: 23 },
  chips: { flexDirection: 'row', gap: 8 },
});
