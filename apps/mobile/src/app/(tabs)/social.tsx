import { accountsIn, NETWORK_IDS, NETWORKS, postsIn, type Network, type SocialAccount, type SocialPost } from '@libertino/contracts';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Linking, StyleSheet, TextInput, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { Row, Sheet } from '@/components/Sheet';
import { Button, Card, NetworkLogo, Problem, Text, useTask } from '@/components/ui';
import { useAccount } from '@/lib/account';
import { cancelPost, disconnectAccount } from '@/lib/api';
import { useSocial } from '@/lib/social';
import { useStudio } from '@/lib/studio';
import { C, F, ROUND, SIDE } from '@/lib/theme';
import { count, moment } from '@/lib/words';

const STATUS: Record<SocialPost['status'], string> = { scheduled: 'Scheduled', 'going out': 'Going out now', finished: 'Posted' };

// Something that can't be undone asks once more first.
function Twice({ ask, yes, busy, onYes }: { ask: string; yes: string; busy: boolean; onYes: () => void }) {
  const [sure, setSure] = useState(false);
  if (!sure) return <Button tone="line" label={ask} disabled={busy} onPress={() => setSure(true)} />;
  return (
    <View style={S.two}>
      <Button tone="danger" label={yes} style={S.half} disabled={busy} onPress={onYes} />
      <Button tone="line" label="Keep it" style={S.half} disabled={busy} onPress={() => setSure(false)} />
    </View>
  );
}

function Post({ post, onCancel, busy }: { post: SocialPost; onCancel?: () => void; busy: boolean }) {
  return (
    <Card style={S.post}>
      <Text look="note">{STATUS[post.status]}, {moment(post.at)}</Text>
      {post.caption ? <Text numberOfLines={4}>{post.caption}</Text> : null}
      {post.places.map(({ account, network, url, problem }) => (
        <View key={`${network} ${account}`} style={S.place}>
          <NetworkLogo network={network} size={20} />
          <View style={{ flex: 1 }}><Text look="strong">{account || NETWORKS[network]}</Text><Problem>{problem}</Problem></View>
          {url ? <Text look="strong" color={C.blue} accessibilityRole="link" style={S.link} onPress={() => void Linking.openURL(url)}>See it</Text> : null}
        </View>
      ))}
      {onCancel && post.status === 'scheduled' ? <Twice ask="Cancel this post" yes="Cancel it" busy={busy} onYes={onCancel} /> : null}
    </Card>
  );
}

function Bluesky({ busy, problem, onSend }: { busy: boolean; problem: string | null; onSend: (handle: string, appPassword: string) => void }) {
  const [handle, setHandle] = useState('');
  const [password, setPassword] = useState('');
  return (
    <View style={S.form}>
      <Text>You can make an app password in Bluesky, under Settings, then Privacy and security. We pass it on to connect your account and don’t keep it.</Text>
      <TextInput accessibilityLabel="Your Bluesky handle" placeholder="you.bsky.social" placeholderTextColor={C.inkMuted} autoCapitalize="none" autoCorrect={false} value={handle} onChangeText={setHandle} style={S.input} />
      <TextInput accessibilityLabel="App password" placeholder="App password" placeholderTextColor={C.inkMuted} secureTextEntry autoCapitalize="none" value={password} onChangeText={setPassword} style={S.input} />
      <Problem>{problem}</Problem>
      <Button label={busy ? 'Connecting…' : 'Connect'} disabled={busy || !handle.trim() || !password.trim()} onPress={() => onSend(handle.trim().replace(/^@/, ''), password.trim())} />
    </View>
  );
}

function Pages() {
  const router = useRouter();
  const { withToken } = useStudio();
  const { social, lately, failed, refresh, connect } = useSocial();
  const [sheet, setSheet] = useState<'networks' | 'bluesky' | SocialAccount | null>(null);
  const task = useTask();
  const close = () => setSheet(null);

  const join = (network: Network) => {
    if (network === 'bluesky') return setSheet('bluesky');
    // The sign-in page can't open over a sheet.
    close();
    void task.run(() => connect({ network }));
  };
  const act = (work: (token: string) => Promise<unknown>) => task.run(async () => {
    await withToken(work);
    close();
    await refresh();
  });

  if (!social) {
    return (
      <Screen onPull={refresh}>
        <Head />
        <View style={S.page}>{failed ? <Card><Text>We couldn’t load your social pages just now.</Text><Button tone="line" label="Try again" onPress={() => void refresh()} /></Card> : <ActivityIndicator color={C.ink} />}</View>
      </Screen>
    );
  }
  const { plan, accounts, upcoming, open, postsUsed } = social;
  const room = plan ? accountsIn(plan.id, plan.extra) : 0;
  return (
    <Screen onPull={refresh}>
      <Head />
      <View style={S.page}>
        {!open ? <Card><Text>Posting to your social pages is coming here soon.</Text></Card> : null}
        {open && !plan ? <Card><Text look="heading">Posting needs a plan</Text><Text>It’s part of the Creator and Agency plans, and this account doesn’t have one yet. Everything else in the app works without it.</Text></Card> : null}
        {plan && accounts?.length ? <Button label="New post" icon="plus" onPress={() => router.push('/post')} /> : null}
        <Problem>{sheet ? null : task.problem}</Problem>

        {plan || accounts?.length ? (
          <View style={S.part}>
            <Text look="heading">Your accounts</Text>
            {plan ? <Text look="note">{accounts ? `${accounts.length} of ${room} accounts connected, and ` : ''}{count(postsUsed)} of {count(postsIn(plan.id, plan.extra))} posts used this month</Text> : null}
            {accounts === null ? <Text>We couldn’t load your accounts just now. Please try again in a minute.</Text> : null}
            {accounts?.length ? <View style={S.list}>{accounts.map((a) => <Row key={a.id} title={a.name || NETWORKS[a.network]} note={NETWORKS[a.network]} left={<NetworkLogo network={a.network} />} onPress={() => setSheet(a)} />)}</View> : null}
            {accounts?.length === 0 ? <Text>Connect your first account, and you can post from here. You’ll sign in on the network’s own page.</Text> : null}
            {plan && accounts && accounts.length < room ? <Button tone="line" label={task.busy ? 'One moment…' : 'Connect an account'} icon="plus" disabled={task.busy} onPress={() => setSheet('networks')} /> : null}
          </View>
        ) : null}

        {upcoming.length > 0 ? <View style={S.part}><Text look="heading">Coming up</Text>{upcoming.map((p) => <Post key={p.id} post={p} busy={task.busy} onCancel={() => void act((t) => cancelPost(t, p.id))} />)}</View> : null}
        {lately.length > 0 ? <View style={S.part}><Text look="heading">Lately</Text>{lately.map((p) => <Post key={p.id} post={p} busy={task.busy} />)}</View> : null}
      </View>

      <Sheet title="Connect an account" open={sheet === 'networks'} onClose={close}>
        {NETWORK_IDS.map((n) => <Row key={n} title={NETWORKS[n]} left={<NetworkLogo network={n} />} onPress={() => join(n)} />)}
      </Sheet>
      <Sheet title="Connect Bluesky" open={sheet === 'bluesky'} onClose={close}>
        <Bluesky busy={task.busy} problem={task.problem} onSend={(handle, appPassword) => { close(); void task.run(() => connect({ network: 'bluesky', bluesky: { handle, appPassword } })); }} />
      </Sheet>
      <Sheet title={typeof sheet === 'object' && sheet ? sheet.name || NETWORKS[sheet.network] : ''} open={typeof sheet === 'object' && sheet !== null} onClose={close}>
        {typeof sheet === 'object' && sheet ? (
          <View style={S.form}>
            <Text>Libertino can post to this {NETWORKS[sheet.network]} account when you ask it to. If you disconnect it, what you’ve already posted stays there.</Text>
            <Problem>{task.problem}</Problem>
            <Twice ask="Disconnect" yes="Disconnect" busy={task.busy} onYes={() => void act((t) => disconnectAccount(t, sheet.id))} />
          </View>
        ) : null}
      </Sheet>
    </Screen>
  );
}

const Head = () => <View style={S.head}><Text look="title">Social</Text><Text>Post what you make to your own pages, now or later.</Text></View>;

export default function Social() {
  const router = useRouter();
  const account = useAccount();
  // Another person on this phone starts fresh.
  if (account.status === 'signed-in') return <Pages key={account.userId} />;
  return <Screen><Head /><View style={S.page}><Card><Text>Log in to connect your accounts and post to them.</Text><Button label="Log in" onPress={() => router.push('/login')} /></Card></View></Screen>;
}

const S = StyleSheet.create({
  head: { gap: 8, padding: SIDE, paddingTop: 24 },
  page: { gap: 24, paddingHorizontal: SIDE, paddingBottom: 48 },
  part: { gap: 12 },
  list: { borderTopWidth: 1, borderColor: C.line, marginHorizontal: -SIDE },
  post: { gap: 10 },
  place: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  link: { paddingVertical: 10, paddingLeft: 10 },
  two: { flexDirection: 'row', gap: 10 },
  half: { flex: 1, paddingHorizontal: 8 },
  form: { gap: 16, padding: SIDE },
  input: { minHeight: 50, paddingHorizontal: 14, borderWidth: 1, borderColor: C.lineStrong, borderRadius: ROUND, backgroundColor: C.white, fontFamily: F.body, fontSize: 16, color: C.ink },
});
