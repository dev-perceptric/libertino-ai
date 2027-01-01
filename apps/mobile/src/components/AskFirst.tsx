import { useRef, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { useAccount } from '@/lib/account';
import { SITE_URL } from '@/lib/links';
import { hasKept, keep } from '@/lib/kept';
import { SIDE } from '@/lib/theme';
import { Sheet } from './Sheet';
import { Button, Text } from './ui';

// Apple asks apps to get a clear yes before anything personal goes to another company's AI. It's asked once for each person,
// right before the first thing they make, add or post.

const keyFor = (userId: string) => `libertino.ai_ok.${userId.replace(/[^\w.-]/g, '_')}`;
// How long the sheet takes to slide away. iOS can't open another page, such as the photo picker, before that.
const SHEET_MS = 700;

// `agreed` answers true once the person has said yes, now or before. `sheet` has to be on the screen for it to ask.
export function useAskFirst(maker?: string) {
  const account = useAccount();
  const userId = account.status === 'signed-in' ? account.userId : null;
  const answer = useRef<((yes: boolean) => void) | null>(null);
  const [open, setOpen] = useState(false);
  const say = (yes: boolean) => {
    if (yes && userId) keep(keyFor(userId));
    setOpen(false);
    const tell = answer.current;
    answer.current = null;
    if (tell) setTimeout(() => tell(yes), SHEET_MS);
  };
  const agreed = async (): Promise<boolean> => {
    if (!userId) return false;
    if (await hasKept(keyFor(userId))) return true;
    return new Promise((done) => { answer.current = done; setOpen(true); });
  };
  const sheet = (
    <Sheet title="Before your first one" open={open} onClose={() => say(false)}>
      <View style={S.page}>
        <Text>Libertino works with other companies’ AI. With your OK, it sends them your words and any picture or video you add:</Text>
        <View style={S.who}><Text look="label">The model you pick</Text><Text>{maker ? `Right now that’s ${maker}. ` : ''}We reach it through OpenRouter or fal, which pass your request along. Some companies keep requests for a while under their own policies.</Text></View>
        <View style={S.who}><Text look="label">DeepInfra</Text><Text>It checks your words, files and captions against our content rules.</Text></View>
        <Text>We don’t give them your name, email or account ID. It helps to leave private details out of what you write.</Text>
        <Text look="strong" accessibilityRole="link" style={S.link} onPress={() => void Linking.openURL(`${SITE_URL}/privacy`)}>Read the privacy page</Text>
        <Button label="I agree" onPress={() => say(true)} />
        <Button tone="line" label="Not now" onPress={() => say(false)} />
      </View>
    </Sheet>
  );
  return { agreed, sheet };
}
const S = StyleSheet.create({ page: { gap: 18, padding: SIDE }, who: { gap: 2 }, link: { paddingVertical: 10, textDecorationLine: 'underline' } });
