import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Linking, ScrollView, StyleSheet, View } from 'react-native';
import { Media } from '@/components/Media';
import { Button, Problem, Text, useTask } from '@/components/ui';
import { SUPPORT_EMAIL } from '@/lib/links';
import { share } from '@/lib/share';
import { useStudio } from '@/lib/studio';
import { C, SIDE } from '@/lib/theme';
import { clock, day, nameOf, priceOf } from '@/lib/words';

export default function One() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { gallery, models, nameFor, remove, begin } = useStudio();
  const creation = gallery?.creations.find((c) => c.id === id);
  const [asking, setAsking] = useState(false);
  const saving = useTask();
  const removing = useTask();
  if (!creation) return <View style={S.wait}>{gallery ? <Text>This one isn’t here anymore.</Text> : <ActivityIndicator color={C.ink} />}</View>;

  const { url } = creation;
  const startFrom = (kind: 'image' | 'video') => {
    begin(kind, { picture: creation.id, model: null });
    router.dismissTo('/');
  };
  const animates = models.some((m) => m.kind === 'video' && m.maxPictures > 0);
  const report = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('A problem with something I made')}&body=${encodeURIComponent(`Creation ${creation.id}\n\n`)}`;
  return (
    <ScrollView contentContainerStyle={S.page}>
      <Stack.Screen options={{ title: nameOf(creation) }} />
      <Media creation={creation} full />
      <View style={S.about}>
        <View style={{ gap: 2 }}>
          <Text look="heading">{nameFor(creation.model) ?? nameOf(creation)}</Text>
          <Text look="note">{[priceOf(creation), creation.width ? `${creation.width} × ${creation.height}` : null, creation.seconds ? clock(creation.seconds) : null].filter(Boolean).join(', ')}</Text>
          {url ? <Text look="note">Kept until {day(creation.expiresAt)}</Text> : null}
        </View>
        <Problem>{saving.problem ?? removing.problem}</Problem>
        {url ? <Button label={saving.busy ? 'Getting it ready…' : 'Save or share'} icon="download" disabled={saving.busy} onPress={() => void saving.run(() => share(url))} /> : null}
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
  wait: { minHeight: 300, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 32, backgroundColor: C.sand },
  about: { gap: 14, padding: SIDE },
  two: { flexDirection: 'row', gap: 10 },
  half: { flex: 1, paddingHorizontal: 8 },
  report: { paddingVertical: 12, textAlign: 'center', textDecorationLine: 'underline' },
});
