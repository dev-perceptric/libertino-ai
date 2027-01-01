import type { ConnectRequest, SocialInfo, SocialPost } from '@libertino/contracts';
import { useFocusEffect } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useCallback, useState } from 'react';
import { Platform } from 'react-native';
import { connectAccount, getPosts, getSocial } from './api';
import { useStudio } from './studio';

// The person's social pages: the plan, the connected accounts, and the posts that are waiting or went out lately.

const DAY_MS = 86_400_000;
const LATELY_DAYS = 14;
const LOOK_EVERY_MS = 5000;
// How long a sheet takes to slide away. iOS can't open the sign-in page before that.
const SHEET_MS = 700;
const NOT_YET = 'We don’t see a new account yet. Please try again, and allow everything the network asks for. Instagram needs a professional or creator account.';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function useSocial() {
  const { withToken } = useStudio();
  const [social, setSocial] = useState<SocialInfo | null>(null);
  const [lately, setLately] = useState<SocialPost[]>([]);
  const [failed, setFailed] = useState(false);

  const refresh = useCallback(async (): Promise<SocialInfo | null> => {
    const now = Date.now();
    const [info, past] = await Promise.all([
      withToken(getSocial).catch(() => null),
      withToken((t) => getPosts(t, new Date(now - LATELY_DAYS * DAY_MS), new Date(now))).catch(() => null),
    ]);
    setFailed(!info);
    if (info) setSocial(info);
    if (past) setLately(past.posts.toReversed());
    return info;
  }, [withToken]);
  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));

  // Opens the network's sign-in page over the app, and closes it again once the new account shows up.
  const connect = async (request: ConnectRequest) => {
    const before = new Set(social?.accounts?.map((a) => a.id));
    const joined = (info: SocialInfo | null) => info?.accounts?.some((a) => !before.has(a.id)) ?? false;
    const [{ url }] = await Promise.all([withToken((t) => connectAccount(t, request)), pause(SHEET_MS)]);
    let open = true;
    const look = async () => {
      while (open) {
        await pause(LOOK_EVERY_MS);
        if (open && joined(await refresh())) {
          if (Platform.OS === 'ios') void WebBrowser.dismissBrowser();
          return;
        }
      }
    };
    void look();
    await WebBrowser.openBrowserAsync(url).finally(() => { open = false; });
    if (!joined(await refresh())) throw new Error(NOT_YET);
  };
  return { social, lately, failed, refresh, connect };
}
