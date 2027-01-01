import { accountsIn, postsIn, SOCIAL_PLANS, type SocialInfo, type SocialPlanId } from '@libertino/contracts';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { SITE_URL } from '@/lib/links';
import { useShop } from '@/lib/shop';
import { C, F } from '@/lib/theme';
import { count, day } from '@/lib/words';
import { Button, Card, Problem, Text, useTask } from './ui';

// The plans that add posting: choosing one, and looking after the one someone has.

type Refresh = () => Promise<unknown>;
const open = (path: string) => void WebBrowser.openBrowserAsync(`${SITE_URL}/${path}`);

// What Apple asks an app to say next to anything that renews.
function FinePrint({ onRestore, busy }: { onRestore?: () => void; busy: boolean }) {
  return (
    <View style={S.fine}>
      <Text look="note">Each plan is for one month and renews every month at the price shown, until you cancel. Apple charges your Apple account. You can cancel in your iPhone’s settings, up to a day before it renews, and keep the plan until the month ends. Credits are separate.</Text>
      <View style={S.links}>
        {onRestore ? <Text look="strong" color={C.blue} accessibilityRole="button" style={S.link} onPress={busy ? undefined : onRestore}>Restore my plan</Text> : null}
        <Text look="strong" color={C.blue} accessibilityRole="link" style={S.link} onPress={() => open('terms')}>Terms</Text>
        <Text look="strong" color={C.blue} accessibilityRole="link" style={S.link} onPress={() => open('privacy')}>Privacy</Text>
      </View>
    </View>
  );
}

function Offer({ id, busy, onPick }: { id: SocialPlanId; busy: boolean; onPick: (id: SocialPlanId) => void }) {
  const shop = useShop();
  const { name, dollars } = SOCIAL_PLANS[id];
  return (
    <Card>
      <Text look="heading">{name}</Text>
      <Text><Text style={S.price}>{shop.planPrices?.[id] ?? `$${dollars}`}</Text> a month</Text>
      <Text>Connect {accountsIn(id, 0)} accounts, and post up to {count(postsIn(id, 0))} times a month. A post on two accounts counts as two.</Text>
      <Button label={busy ? 'One moment…' : `Choose ${name}`} disabled={busy || !shop.open} onPress={() => onPick(id)} />
    </Card>
  );
}

const useBuying = (refresh: Refresh) => {
  const shop = useShop();
  const task = useTask();
  const pick = (id: SocialPlanId) => void task.run(async () => { await shop.buyPlan(id); await refresh(); });
  const { restore } = shop;
  return { ...task, pick, restore: restore ? () => void task.run(async () => { await restore(); await refresh(); }) : undefined };
};

export function Plans({ refresh }: { refresh: Refresh }) {
  const { busy, problem, pick, restore } = useBuying(refresh);
  return (
    <View style={S.part}>
      <Text look="heading">Choose a plan to start posting</Text>
      <Text>A plan lets you connect your pages and post to them from here. Everything else in the app works without one.</Text>
      <Problem>{problem}</Problem>
      {(Object.keys(SOCIAL_PLANS) as SocialPlanId[]).map((id) => <Offer key={id} id={id} busy={busy} onPick={pick} />)}
      <FinePrint onRestore={restore} busy={busy} />
    </View>
  );
}

export function YourPlan({ plan, refresh }: { plan: NonNullable<SocialInfo['plan']>; refresh: Refresh }) {
  const shop = useShop();
  const { busy, problem, pick } = useBuying(refresh);
  const managing = useTask();
  const [growing, setGrowing] = useState(false);
  const { manage } = shop;
  const byApple = plan.by === 'apple' && manage !== null;
  return (
    <View style={S.part}>
      <Text look="heading">Your plan</Text>
      <Text>{SOCIAL_PLANS[plan.id].name}. {plan.renews ? 'It renews' : 'It ends'} on {day(plan.periodEnd)}.</Text>
      {plan.by === 'card' ? <Text look="note">This plan is paid by card on our website, so changes are made there.</Text> : null}
      <Problem>{problem ?? managing.problem}</Problem>
      {byApple && plan.id === 'creator' && !growing ? <Button tone="line" label="Move up to Agency" onPress={() => setGrowing(true)} /> : null}
      {byApple && plan.id === 'creator' && growing ? <><Offer id="agency" busy={busy} onPick={pick} /><Text look="note">Agency starts right away, and Apple gives back what’s left of this month’s Creator plan.</Text><FinePrint busy={busy} /></> : null}
      {byApple ? <Button tone="line" label="Change or cancel" disabled={managing.busy} onPress={() => void managing.run(async () => { await manage(); await refresh(); })} /> : null}
    </View>
  );
}

const S = StyleSheet.create({
  part: { gap: 12 },
  price: { fontFamily: F.head, fontSize: 26, lineHeight: 32, color: C.ink },
  fine: { gap: 4 },
  links: { flexDirection: 'row', flexWrap: 'wrap', gap: 20 },
  link: { paddingVertical: 10 },
});
