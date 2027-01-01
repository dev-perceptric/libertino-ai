import type { CreditAmount } from '@libertino/contracts';
import { createContext, use } from 'react';

export type Shop = {
  // False until the store can take a purchase.
  open: boolean;
  // In the person's own currency, once the App Store has sent them.
  prices: Partial<Record<CreditAmount, string>> | null;
  problem: string | null;
  buy: (amount: CreditAmount) => Promise<void>;
};
export const ShopContext = createContext<Shop | null>(null);
export const useShop = (): Shop => {
  const shop = use(ShopContext);
  if (!shop) throw new Error('useShop needs ShopProvider');
  return shop;
};
