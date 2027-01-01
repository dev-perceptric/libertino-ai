import { APPLE_PRODUCTS, CREDIT_AMOUNTS, type CreditAmount } from '@libertino/contracts';
import { createPurchaseFlow, isUserCancelledError, requestPurchase, useIAP, type Purchase, type PurchaseFlow, type PurchaseFlowStatus } from 'expo-iap';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAccount } from './account';
import { sendAppleReceipt, startApplePurchase } from './api';
import { ShopContext, type Shop } from './shopContext';
import { useStudio } from './studio';

export { useShop } from './shopContext';

// Buying credits through the App Store. Our server checks Apple's receipt and adds the credits, and only then is the
// purchase marked as done. If the app closes or the connection drops in between, the next start picks it up again.

const SKUS = CREDIT_AMOUNTS.map((a) => APPLE_PRODUCTS[a]);
const NO_PRODUCTS = 'The App Store isn’t showing our credit packs right now. Please try again in a little while.';
const ON_ITS_WAY = 'Your payment went through, but we couldn’t add the credits yet. There’s no need to pay again. We’ll keep trying each time you open the app.';
const WAITING = 'This purchase is waiting for approval. Your credits will show up once it’s approved.';
const NOT_BOUGHT = 'The App Store couldn’t finish that purchase. Please try again in a minute.';

const wordsFor = (status: PurchaseFlowStatus): string | null =>
  status.status === 'entitled' ? null : status.status === 'store_pending' ? WAITING : ON_ITS_WAY;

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
      isConsumable: () => true,
      confirmWithBackend: async (purchase) => {
        const receipt = purchase.purchaseToken;
        if (!receipt) throw new Error(ON_ITS_WAY);
        await withToken((t) => sendAppleReceipt(t, receipt));
        void refresh();
        return { status: 'entitled', alreadyGranted: false };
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
  const { connected, products, fetchProducts } = useIAP({
    purchaseFlow: flow,
    onPurchaseFlowOutcome: ({ purchase, status }) => {
      const words = wordsFor(status);
      if (!settle(purchase.productId, words ? new Error(words) : null)) setProblem(words);
    },
    onPurchaseError: (error) => { settle(null, isUserCancelledError(error) ? null : new Error(NOT_BOUGHT)); },
  });
  useEffect(() => {
    if (connected) void fetchProducts({ skus: SKUS, type: 'in-app' }).catch(() => {});
  }, [connected, fetchProducts]);

  const shop = useMemo<Shop>(() => {
    const prices: Shop['prices'] = {};
    for (const a of CREDIT_AMOUNTS) {
      const found = products.find((p) => p.id === APPLE_PRODUCTS[a]);
      if (found) prices[a] = found.displayPrice;
    }
    return {
      open: connected && flow !== undefined, prices, problem,
      buy: async (amount: CreditAmount) => {
        setProblem(null);
        const sku = APPLE_PRODUCTS[amount];
        if (!prices[amount]) {
          await fetchProducts({ skus: SKUS, type: 'in-app' }).catch(() => {});
          throw new Error(NO_PRODUCTS);
        }
        // Apple keeps this id with the payment, which is how the server knows whose it is.
        const { id } = await withToken((t) => startApplePurchase(t, amount));
        await new Promise<void>((done, fail) => {
          waiting.current = { sku, done, fail };
          requestPurchase({ request: { apple: { sku, appAccountToken: id } }, type: 'in-app' }).catch((error: unknown) => {
            settle(sku, isUserCancelledError(error) ? null : new Error(NOT_BOUGHT));
          });
        });
      },
    };
  }, [connected, flow, products, problem, fetchProducts, withToken]);
  return <ShopContext value={shop}>{children}</ShopContext>;
}
