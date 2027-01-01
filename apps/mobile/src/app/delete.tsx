import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { Button, Card, Pixel, Problem, Text, useTask } from '@/components/ui';
import { useAccount } from '@/lib/account';
import { deleteAccount, getSocial } from '@/lib/api';
import { useShop } from '@/lib/shop';
import { useStudio } from '@/lib/studio';
import { SIDE } from '@/lib/theme';
import { credits } from '@/lib/words';

const LOGIN_LEFT = 'Your files, credits and history are deleted, but your login is still there. Please sign out, log in again, and press Delete once more to finish.';

export default function DeleteAccount() {
  const router = useRouter();
  const account = useAccount();
  const { info, withToken } = useStudio();
  const [sure, setSure] = useState(false);
  const task = useTask();
  const emptied = useRef(false);
  const left = info?.credits ?? 0;
  const { manage } = useShop();
  const [appleRenews, setAppleRenews] = useState(false);
  useEffect(() => { void withToken(getSocial).then(({ plan }) => setAppleRenews(plan?.by === 'apple' && plan.renews), () => {}); }, [withToken]);

  const erase = () => task.run(async () => {
    if (account.status !== 'signed-in') return;
    if (!emptied.current) await withToken(deleteAccount);
    emptied.current = true;
    await account.deleteLogin().catch(() => { throw new Error(LOGIN_LEFT); });
    router.replace('/');
  });
  return (
    <ScrollView contentContainerStyle={S.page}>
      <Pixel name="trash" size={32} />
      <Text look="title">Delete your account?</Text>
      <Text>This deletes your login, everything in your gallery and your history. If you have a Creator or Agency plan, it ends today and your social accounts are disconnected.</Text>
      {left > 0 ? <Card><Text look="label">You still have {credits(left)}</Text><Text>They go with your account, and we can’t bring them back later.</Text></Card> : null}
      {appleRenews ? <Card><Text look="label">Please cancel your plan with Apple first</Text><Text>We can’t stop Apple’s payments for you, so Apple would keep charging every month after your account is gone.</Text>{manage ? <Button tone="line" label="Cancel with Apple" onPress={() => void manage().catch(() => {})} /> : null}</Card> : null}
      <Text>You may want to save anything you’d like to keep first. We keep a record of past payments for our bookkeeping.</Text>
      <Problem>{task.problem}</Problem>
      {sure
        ? <Button tone="danger" label={task.busy ? 'Deleting…' : 'Yes, delete it for good'} disabled={task.busy} onPress={() => void erase()} />
        : <Button tone="danger" label="Delete my account" onPress={() => setSure(true)} />}
      <Button tone="line" label="Keep my account" disabled={task.busy} onPress={() => router.back()} />
    </ScrollView>
  );
}
const S = StyleSheet.create({ page: { gap: 16, padding: SIDE + 6, paddingTop: 24, paddingBottom: 48 } });
