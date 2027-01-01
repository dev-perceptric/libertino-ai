import { useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, RefreshControl, ScrollView, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useStudio } from '@/lib/studio';
import { C } from '@/lib/theme';

// A page opened from the menu. Pulling down looks everything up again.
export function Screen({ children, onPull }: { children: ReactNode; onPull?: () => Promise<unknown> }) {
  const { bottom } = useSafeAreaInsets();
  const { refresh } = useStudio();
  const [pulling, setPulling] = useState(false);
  const pull = async () => {
    setPulling(true);
    await Promise.all([refresh(), onPull?.()]);
    setPulling(false);
  };
  return (
    <KeyboardAvoidingView style={S.page} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" contentContainerStyle={{ paddingBottom: bottom }} refreshControl={<RefreshControl refreshing={pulling} onRefresh={() => void pull()} />}>{children}</ScrollView>
    </KeyboardAvoidingView>
  );
}
const S = StyleSheet.create({ page: { flex: 1, backgroundColor: C.paper } });
