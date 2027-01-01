import type { CreditAmount, SocialPlanId } from '@libertino/contracts';
import * as WebBrowser from 'expo-web-browser';
import { useMemo, type ReactNode } from 'react';
import { buyCredits, buyPlanByCard } from './api';
import { ShopContext, type Shop } from './shopContext';
import { useStudio } from './studio';

export { useShop } from './shopContext';

// Buying credits and plans outside the iPhone, such as in the browser preview: the web app's own payment page. The iPhone uses
// shop.ios.tsx, because Apple asks apps to sell through the App Store.
export function ShopProvider({ children }: { children: ReactNode }) {
  const { info, withToken, refresh } = useStudio();
  const open = info?.card ?? false;
  const shop = useMemo<Shop>(() => ({
    open, prices: null, problem: null, planPrices: null, restore: null, manage: null,
    buy: async (amount: CreditAmount) => {
      const { url } = await withToken((t) => buyCredits(t, amount));
      await WebBrowser.openBrowserAsync(url);
      await refresh();
    },
    buyPlan: async (plan: SocialPlanId) => {
      const { url } = await withToken((t) => buyPlanByCard(t, plan));
      if (url) await WebBrowser.openBrowserAsync(url);
    },
  }), [open, withToken, refresh]);
  return <ShopContext value={shop}>{children}</ShopContext>;
}
