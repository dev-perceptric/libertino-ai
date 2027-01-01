import { APPLE_PLANS, APPLE_PRODUCTS, CREDIT_AMOUNTS, SOCIAL_PLANS, type CreditAmount, type SocialPlanId } from '@libertino/contracts';
import { createPurchaseFlow, isUserCancelledError, requestPurchase, showManageSubscriptionsIOS, useIAP, type Purchase, type PurchaseFlow, type PurchaseFlowStatus } from 'expo-iap';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAccount } from './account';
import { sendAppleReceipt, startApplePlan, startApplePurchase } from './api';
import { ShopContext, type Shop } from './shopContext';
import { useStudio } from './studio';

export { useShop } from './shopContext';

// Buying credits and plans through the App Store. Our server checks Apple's receipt and adds what was bought, and only
// then is the purchase marked as done. If the app closes or the connection drops in between, the next start picks it up again.

const SKUS = CREDIT_AMOUNTS.map((a) => APPLE_PRODUCTS[a]);
const PLANS = Object.keys(SOCIAL_PLANS) as SocialPlanId[];
const PLAN_SKUS = PLANS.map((p) => APPLE_PLANS[p]);
const NO_PRODUCTS = 'The App Store isn’t showing this right now. Please try again in a little while.';
const ON_ITS_WAY = 'Your payment went through, but we couldn’t add it to your account yet. There’s no need to pay again. We’ll keep trying each time you open the app.';
const WAITING = 'This purchase is waiting for approval. It will show up here once it’s approved.';
const NOT_BOUGHT = 'The App Store couldn’t finish that purchase. Please try again in a minute.';

const NOT_YOURS = 'This Apple account’s plan belongs to another Libertino login. Log in with that one to use it.';
const NOTHING = 'We didn’t find a plan on this Apple account. If you bought one with another Apple account, switch to that one and try again.';

const wordsFor = (status: PurchaseFlowStatus): string | null =>
  status.status === 'entitled' ? null : status.status === 'ownership_conflict' ? NOT_YOURS : status.status === 'store_pending' ? WAITING : ON_ITS_WAY;

type Waiting = { sku: string; done: () => void; fail: (error: Error) => void };

export function ShopProvider({ children }: { children: ReactNode }) {
  const account = useAccount();
  const userId = account.status === 'signed-in' ? account.userId : null;
  const { withToken, refresh } = useStudio();
  const [flow, setFlow] = useState<PurchaseFlow<Purchase>>();
  const [problem, setProblem] = useState<string | null>(null);
  const waiting = useRef<Waiting | null>(null);

  // One for each person, so a purchase is never sent with someone else's login.
  useEffect(() => {
    if (!userId) return;
    const next = createPurchaseFlow({
      isConsumable: (sku) => !PLAN_SKUS.includes(sku),
      confirmWithBackend: async (purchase) => {
        const receipt = purchase.purchaseToken;
        if (!receipt) throw new Error(ON_ITS_WAY);
        const { yours } = await withToken((t) => sendAppleReceipt(t, receipt));
        void refresh();
        return yours ? { status: 'entitled', alreadyGranted: false } : { status: 'ownership_conflict', alreadyGranted: true };
      },
    });
    setFlow(next);
    return () => { next.dispose(); setFlow(undefined); };
  }, [userId, withToken, refresh]);

  const settle = (sku: string | null, error: Error | null) => {
    const now = waiting.current;
    if (!now || (sku && now.sku !== sku)) return false;
    waiting.current = null;
    if (error) now.fail(error); else now.done();
    return true;
  };
  const { connected, products, subscriptions, fetchProducts } = useIAP({
    purchaseFlow: flow,
    onPurchaseFlowOutcome: ({ purchase, status }) => {
      const words = wordsFor(status);
      // A renewal of someone else's plan can arrive at any time, and there's nothing to do about it here.
      if (!settle(purchase.productId, words ? new Error(words) : null) && words !== NOT_YOURS) setProblem(words);
    },
    onPurchaseError: (error) => { settle(null, isUserCancelledError(error) ? null : new Error(NOT_BOUGHT)); },
  });
  useEffect(() => {
    if (!connected) return;
    void fetchProducts({ skus: SKUS, type: 'in-app' }).catch(() => {});
    void fetchProducts({ skus: PLAN_SKUS, type: 'subs' }).catch(() => {});
  }, [connected, fetchProducts]);

  const shop = useMemo<Shop>(() => {
    const prices: Shop['prices'] = {};
    for (const a of CREDIT_AMOUNTS) {
      const found = products.find((p) => p.id === APPLE_PRODUCTS[a]);
      if (found) prices[a] = found.displayPrice;
    }
    const planPrices: NonNullable<Shop['planPrices']> = {};
    for (const p of PLANS) {
      const found = subscriptions.find((s) => s.id === APPLE_PLANS[p]);
      if (found) planPrices[p] = found.displayPrice;
    }
    const pay = async (type: 'in-app' | 'subs', sku: string, shown: boolean, start: (token: string) => Promise<{ id: string }>) => {
      setProblem(null);
      if (!shown) {
        await fetchProducts({ skus: type === 'subs' ? PLAN_SKUS : SKUS, type }).catch(() => {});
        throw new Error(NO_PRODUCTS);
      }
      // Apple keeps this id with the payment, which is how the server knows whose it is.
      const { id } = await withToken(start);
      await new Promise<void>((done, fail) => {
        waiting.current = { sku, done, fail };
        requestPurchase({ request: { apple: { sku, appAccountToken: id } }, type }).catch((error: unknown) => {
          settle(sku, isUserCancelledError(error) ? null : new Error(NOT_BOUGHT));
        });
      });
    };
    return {
      open: connected && flow !== undefined, prices, problem, planPrices,
      buy: (amount: CreditAmount) => pay('in-app', APPLE_PRODUCTS[amount], Boolean(prices[amount]), (t) => startApplePurchase(t, amount)),
      buyPlan: (plan: SocialPlanId) => pay('subs', APPLE_PLANS[plan], Boolean(planPrices[plan]), (t) => startApplePlan(t, plan)),
      restore: async () => {
        setProblem(null);
        const found = (await flow?.recoverPurchases({ includeFinished: true }))?.filter((o) => PLAN_SKUS.includes(o.purchase.productId)) ?? [];
        if (found.some((o) => o.status.status === 'entitled')) return;
        throw new Error((found[0] && wordsFor(found[0].status)) ?? NOTHING);
      },
      manage: async () => { await showManageSubscriptionsIOS(); },
    };
  }, [connected, flow, products, subscriptions, problem, fetchProducts, withToken]);
  return <ShopContext value={shop}>{children}</ShopContext>;
}
