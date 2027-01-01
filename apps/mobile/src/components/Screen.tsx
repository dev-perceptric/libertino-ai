import { Link } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAccount } from '@/lib/account';
import { useStudio } from '@/lib/studio';
import { C, F, SIDE } from '@/lib/theme';
import { count } from '@/lib/words';
import { Pixel, Text } from './ui';

function Top() {
  const account = useAccount();
  const { info } = useStudio();
  const signedIn = account.status === 'signed-in';
  return (
    <View style={S.top}>
      <View style={S.brand}><Pixel name="mark" size={26} /><Text style={S.name}>Libertino</Text></View>
      {account.status === 'loading' ? null : (
        <Link href={signedIn ? '/credits' : '/login'} style={S.pill} accessibilityLabel={signedIn && info ? `${count(info.credits)} credits. Add more` : undefined}>
          <Text look="strong">{signedIn ? (info ? `${count(info.credits)} credits` : 'Credits') : 'Log in'}</Text>
        </Link>
      )}
    </View>
  );
}

// A tab's page: the brand and the balance on top, and everything else scrolling under them.
export function Screen({ children, onPull }: { children: ReactNode; onPull?: () => Promise<unknown> }) {
  const { top } = useSafeAreaInsets();
  const { refresh } = useStudio();
  const [pulling, setPulling] = useState(false);
  const pull = async () => {
    setPulling(true);
    await Promise.all([refresh(), onPull?.()]);
    setPulling(false);
  };
  return (
    <KeyboardAvoidingView style={[S.page, { paddingTop: top }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Top />
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" refreshControl={<RefreshControl refreshing={pulling} onRefresh={() => void pull()} />}>{children}</ScrollView>
    </KeyboardAvoidingView>
  );
}

const S = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.paper },
  top: { height: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: SIDE, borderBottomWidth: 1, borderColor: C.line },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  name: { fontFamily: F.head, fontSize: 22, lineHeight: 28, letterSpacing: -0.5, color: C.ink },
  pill: { paddingHorizontal: 14, paddingVertical: 8, borderWidth: 1, borderColor: C.lineStrong, borderRadius: 6, backgroundColor: C.white },
});
