import { CREDIT_AMOUNTS, CREDITS_PER_DOLLAR, type CreditAmount, type CreditHistory } from '@libertino/contracts';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Button, Card, Problem, Text, useTask } from '@/components/ui';
import { getHistory } from '@/lib/api';
import { useShop } from '@/lib/shop';
import { useStudio } from '@/lib/studio';
import { C, F, ROUND, SIDE } from '@/lib/theme';
import { count, day, dollars, lineTitle } from '@/lib/words';

export default function Credits() {
  const { info, nameFor, withToken } = useStudio();
  const shop = useShop();
  const [amount, setAmount] = useState<CreditAmount>(CREDIT_AMOUNTS[1]);
  const [history, setHistory] = useState<CreditHistory | null>(null);
  const paying = useTask();
  const reading = useTask();
  const balance = info?.credits;
  const load = useCallback(() => withToken((t) => getHistory(t)).then(setHistory), [withToken]);
  // Looked up again whenever the balance moves, such as when a payment lands.
  useEffect(() => { void load().catch(() => {}); }, [balance, load]);

  const price = (a: CreditAmount) => shop.prices?.[a] ?? `$${a}`;
  const older = () => reading.run(async () => {
    const page = await withToken((t) => getHistory(t, history?.next ?? undefined));
    setHistory((old) => old && { ...old, lines: [...old.lines, ...page.lines], next: page.next });
  });
  return (
    <ScrollView contentContainerStyle={S.page}>
      <View style={S.balance}>
        <Text look="note" color={C.faint}>Your balance</Text>
        <Text style={S.big}>{balance === undefined ? '…' : count(balance)}</Text>
        <Text color={C.white}>{balance === undefined ? ' ' : `credits, worth ${dollars(balance)}`}</Text>
      </View>
      <Card>
        <Text look="heading">Add credits</Text>
        <View style={S.packs}>
          {CREDIT_AMOUNTS.map((a) => (
            <Pressable key={a} accessibilityRole="radio" accessibilityState={{ checked: a === amount }} onPress={() => setAmount(a)} style={[S.pack, a === amount && S.on]}>
              <Text style={S.dollars}>{price(a)}</Text><Text look="note">{count(a * CREDITS_PER_DOLLAR)} credits</Text>
            </Pressable>
          ))}
        </View>
        <Problem>{paying.problem ?? shop.problem}</Problem>
        <Button label={paying.busy ? 'One moment…' : `Add ${count(amount * CREDITS_PER_DOLLAR)} credits`} disabled={paying.busy || !shop.open} onPress={() => void paying.run(() => shop.buy(amount))} />
        <Text look="note">You pay once, nothing renews, and your credits don’t expire.</Text>
      </Card>
      <Card style={{ gap: 0 }}>
        <Text look="heading" style={{ marginBottom: 8 }}>History</Text>
        {history?.lines.length === 0 ? <Text>Every credit you add or use will be listed here.</Text> : null}
        {history?.lines.map((l) => (
          <View key={l.id} style={S.line}>
            <View style={{ flex: 1 }}><Text look="strong">{lineTitle(l)}</Text><Text look="note">{[nameFor(l.made?.model), day(l.at)].filter(Boolean).join(', ')}</Text></View>
            <Text look="strong" color={l.credits > 0 ? C.blue : C.ink}>{l.credits > 0 ? '+' : l.credits < 0 ? '−' : ''}{count(Math.abs(l.credits))}</Text>
          </View>
        ))}
        <Problem>{reading.problem}</Problem>
        {history?.next ? <Button tone="line" label="Show more" disabled={reading.busy} onPress={() => void older()} /> : null}
      </Card>
    </ScrollView>
  );
}

const S = StyleSheet.create({
  page: { gap: 16, padding: SIDE, paddingBottom: 48 },
  balance: { gap: 2, padding: 20, borderRadius: ROUND, backgroundColor: C.night },
  big: { fontFamily: F.head, fontSize: 48, lineHeight: 56, letterSpacing: -1.5, color: C.white },
  packs: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  pack: { width: '47%', flexGrow: 1, padding: 14, borderWidth: 1, borderColor: C.lineStrong, borderRadius: ROUND },
  on: { borderColor: C.ink, backgroundColor: C.yellowSoft },
  dollars: { fontFamily: F.head, fontSize: 22, lineHeight: 28, color: C.ink },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, borderTopWidth: 1, borderColor: C.line },
});
