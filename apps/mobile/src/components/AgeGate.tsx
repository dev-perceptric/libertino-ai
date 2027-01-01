import { useEffect, useState } from 'react';
import { Linking, Modal, StyleSheet, View } from 'react-native';
import { hasKept, keep } from '@/lib/kept';
import { SITE_URL } from '@/lib/links';
import { C, ROUND } from '@/lib/theme';
import { Button, Pixel, Text } from './ui';

const KEY = 'libertino.age_ok';

export function AgeGate() {
  const [asking, setAsking] = useState(false);
  useEffect(() => { void hasKept(KEY).then((ok) => setAsking(!ok)); }, []);
  return (
    <Modal visible={asking} transparent animationType="fade">
      <View style={S.behind}>
        <View style={S.dialog}>
          <Pixel name="torch" size={36} />
          <Text look="heading">Welcome to Libertino</Text>
          <Text>Libertino is for adults 18 and over. By continuing you confirm you’re 18+ and agree to the Terms.</Text>
          <Text color={C.ink} style={{ textDecorationLine: 'underline' }} accessibilityRole="link" onPress={() => void Linking.openURL(`${SITE_URL}/terms`)}>Read the Terms</Text>
          <Button label="Continue" onPress={() => { keep(KEY); setAsking(false); }} style={{ alignSelf: 'stretch' }} />
        </View>
      </View>
    </Modal>
  );
}

const S = StyleSheet.create({
  behind: { flex: 1, justifyContent: 'center', padding: 24, backgroundColor: 'rgba(23,22,28,0.5)' },
  dialog: { alignItems: 'flex-start', gap: 16, padding: 24, borderRadius: ROUND, backgroundColor: C.paper },
});
