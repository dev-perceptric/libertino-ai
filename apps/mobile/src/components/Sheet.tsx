import type { ReactNode } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { C, SIDE } from '@/lib/theme';
import { Pixel, Text } from './ui';

export function Sheet({ title, open, onClose, children }: { title: string; open: boolean; onClose: () => void; children: ReactNode }) {
  return (
    <Modal visible={open} animationType={Platform.OS === 'web' ? 'none' : 'slide'} presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={S.head}>
        <Text look="heading">{title}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={S.close}><Pixel name="cross" /></Pressable>
      </View>
      <ScrollView style={S.body} contentContainerStyle={S.inside} keyboardShouldPersistTaps="handled">{children}</ScrollView>
    </Modal>
  );
}

export function Row({ title, note, left, right, on, onPress }: { title: string; note?: string; left?: ReactNode; right?: ReactNode; on?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} onPress={onPress} style={({ pressed }) => [S.row, on && S.on, pressed && { backgroundColor: C.sand }]}>
      {left}
      <View style={S.words}><Text look="label">{title}</Text>{note ? <Text look="note" numberOfLines={2}>{note}</Text> : null}</View>
      {right}
      {on ? <Pixel name="check" size={16} /> : null}
    </Pressable>
  );
}

const S = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: SIDE, paddingRight: 6, minHeight: 60, borderBottomWidth: 1, borderColor: C.line, backgroundColor: C.paper },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, backgroundColor: C.paper },
  inside: { paddingBottom: 48 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 60, paddingHorizontal: SIDE, paddingVertical: 11, borderBottomWidth: 1, borderColor: C.line },
  on: { backgroundColor: C.yellowSoft },
  words: { flex: 1, gap: 1 },
});
