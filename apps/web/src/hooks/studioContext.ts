'use client';
import { createContext, use } from 'react';
import type { useStudio } from './useStudio';

// The balance and the gallery stay loaded while people move between the studio's pages.
export type StudioState = ReturnType<typeof useStudio>;
export type WithToken = StudioState['withToken'];

export const StudioContext = createContext<StudioState | null>(null);

export const useStudioState = (): StudioState => {
  const state = use(StudioContext);
  if (!state) throw new Error('used outside the studio');
  return state;
};
