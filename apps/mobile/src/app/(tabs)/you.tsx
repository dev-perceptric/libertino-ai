import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Linking, StyleSheet, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { Row } from '@/components/Sheet';
import { Button, Pixel, Text } from '@/components/ui';
import { useAccount } from '@/lib/account';
import { CONNECT_URL, SITE_URL, SUPPORT_EMAIL } from '@/lib/links';
import { useStudio } from '@/lib/studio';
import { C, SIDE } from '@/lib/theme';
import { credits } from '@/lib/words';

const PAGES = [['Privacy', 'privacy', 'lock'], ['Terms', 'terms', 'doc'], ['Rules', 'rules', 'scales'], ['Support', 'support', 'talk']] as const;

export default function You() {
  const router = useRouter();
  const account = useAccount();
  const { info } = useStudio();
  const signedIn = account.status === 'signed-in';
  const open = (url: string) => void WebBrowser.openBrowserAsync(url);
  const next = <Pixel name="next" size={12} color={C.inkMuted} />;
  const mail = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('Please delete my account')}`;
  return (
    <Screen>
      <View style={S.head}>
        <Text look="title">You</Text>
        <Text>{signedIn ? account.email : 'Log in to make things and keep them in your gallery.'}</Text>
        {signedIn ? null : <Button label="Log in" onPress={() => router.push('/login')} />}
      </View>
      <View style={S.list}>
        {signedIn ? <Row title="Credits" note={info ? `You have ${credits(info.credits)}` : undefined} left={<Pixel name="spark" />} right={next} onPress={() => router.push('/credits')} /> : null}
        <Row title="Use it in Claude or ChatGPT" note="Make things right inside your chats" left={<Pixel name="clip" />} right={next} onPress={() => open(CONNECT_URL)} />
        {PAGES.map(([name, path, icon]) => <Row key={path} title={name} left={<Pixel name={icon} />} right={next} onPress={() => open(`${SITE_URL}/${path}`)} />)}
        {signedIn ? <Row title="Delete my account" note="Opens an email to us, and we’ll take care of it" left={<Pixel name="trash" />} right={next} onPress={() => void Linking.openURL(mail)} /> : null}
        {signedIn ? <Row title="Sign out" left={<Pixel name="leave" />} onPress={() => void account.signOut()} /> : null}
      </View>
    </Screen>
  );
}
const S = StyleSheet.create({ head: { gap: 10, padding: SIDE, paddingTop: 24 }, list: { borderTopWidth: 1, borderColor: C.line } });
