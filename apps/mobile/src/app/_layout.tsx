import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AgeGate } from '@/components/AgeGate';
import { AccountProvider } from '@/lib/account';
import { ShopProvider } from '@/lib/shop';
import { StudioProvider } from '@/lib/studio';
import { C, F } from '@/lib/theme';

void SplashScreen.preventAutoHideAsync();

export default function Layout() {
  const [ready, failed] = useFonts({
    [F.head]: require('../../assets/fonts/HostGrotesk-500.ttf'), [F.headPlain]: require('../../assets/fonts/HostGrotesk-400.ttf'),
    [F.body]: require('../../assets/fonts/Inter-400.ttf'), [F.strong]: require('../../assets/fonts/Inter-500.ttf'),
  });
  const shown = ready || failed !== null;
  useEffect(() => { if (shown) void SplashScreen.hideAsync(); }, [shown]);
  if (!shown) return null;
  return (
    <AccountProvider>
      <StudioProvider>
        <ShopProvider>
          <StatusBar style="dark" />
          <Stack screenOptions={{ contentStyle: { backgroundColor: C.paper }, headerStyle: { backgroundColor: C.paper }, headerTintColor: C.ink, headerTitleStyle: { fontFamily: F.head, fontSize: 18 }, headerShadowVisible: false, headerBackButtonDisplayMode: 'minimal' }}>
            <Stack.Screen name="index" options={{ headerShown: false, title: 'Chat' }} />
            <Stack.Screen name="gallery" options={{ title: '' }} />
            <Stack.Screen name="social" options={{ title: '' }} />
            <Stack.Screen name="you" options={{ title: '' }} />
            <Stack.Screen name="credits" options={{ title: 'Credits' }} />
            <Stack.Screen name="creation/[id]" options={{ title: '' }} />
            <Stack.Screen name="post" options={{ title: 'New post' }} />
            <Stack.Screen name="delete" options={{ title: 'Delete account' }} />
            <Stack.Screen name="login" options={{ title: 'Log in', presentation: 'modal' }} />
          </Stack>
          <AgeGate />
        </ShopProvider>
      </StudioProvider>
    </AccountProvider>
  );
}
