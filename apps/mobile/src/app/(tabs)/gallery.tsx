import { KEEP_DAYS, type CreationKind } from '@libertino/contracts';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { MadeGrid } from '@/components/Made';
import { Screen } from '@/components/Screen';
import { Button, Card, Chip, Text } from '@/components/ui';
import { useAccount } from '@/lib/account';
import { useStudio } from '@/lib/studio';
import { SIDE } from '@/lib/theme';
import { KINDS, MANY, NAMES } from '@/lib/words';

export default function Gallery() {
  const router = useRouter();
  const signedIn = useAccount().status === 'signed-in';
  const { gallery, failed, refresh, more } = useStudio();
  const [only, setOnly] = useState<CreationKind | null>(null);
  const list = gallery?.creations.filter((c) => !only || c.kind === only) ?? [];
  return (
    <Screen>
      <View style={S.head}><Text look="title">Your gallery</Text><Text>Everything you make stays here for {KEEP_DAYS} days, so please save anything you’d like to keep.</Text></View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={S.row}>
        <Chip label="All" on={only === null} onPress={() => setOnly(null)} />
        {KINDS.map((k) => <Chip key={k} label={`${NAMES[k]}s`} on={only === k} onPress={() => setOnly(k)} />)}
      </ScrollView>
      <View style={S.page}>
        <MadeGrid list={list} />
        {failed && !gallery ? <Card><Text>We couldn’t open your gallery just now.</Text><Button tone="line" label="Try again" onPress={() => void refresh()} /></Card> : null}
        {!signedIn || (gallery && list.length === 0) ? (
          <Card>
            <Text look="heading">There’s nothing here yet.</Text>
            <Text>{signedIn ? `The ${only ? MANY[only] : 'things'} you make will show up here.` : 'Log in to see what you’ve made.'}</Text>
            <Button label={signedIn ? 'Make something' : 'Log in'} onPress={() => (signedIn ? router.navigate({ pathname: '/make', params: { kind: only ?? 'image' } }) : router.push('/login'))} />
          </Card>
        ) : null}
        {gallery?.next ? <Button tone="line" label="Show more" onPress={() => void more().catch(() => {})} /> : null}
      </View>
    </Screen>
  );
}
const S = StyleSheet.create({ head: { gap: 8, padding: SIDE, paddingTop: 24 }, row: { gap: 8, paddingHorizontal: SIDE }, page: { gap: 18, padding: SIDE, paddingBottom: 40 } });
