import { Image } from 'expo-image';
import { useRouter, type Href } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut, SlideInLeft, SlideOutLeft } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SCENES } from '@/data/art';
import { useAccount } from '@/lib/account';
import { useStudio } from '@/lib/studio';
import { C, F, SIDE } from '@/lib/theme';
import { credits, ICONS, nameOf } from '@/lib/words';
import { Still } from './Made';
import { Button, Pixel, Text } from './ui';

// Everything that isn't the chat: the gallery, posting, credits and the account. It slides over the chat from the left.

const RECENT = 9;
const MS = 220;

export function Menu({ onClose, onNew }: { onClose: () => void; onNew: () => void }) {
  const router = useRouter();
  const account = useAccount();
  const { info, gallery } = useStudio();
  const { top, bottom } = useSafeAreaInsets();
  const signedIn = account.status === 'signed-in';
  const go = (to: Href) => { onClose(); router.push(to); };
  const link = (icon: string, label: string, onPress: () => void, note?: string) => (
    <Pressable key={label} accessibilityRole="button" onPress={onPress} style={({ pressed }) => [S.link, pressed && { backgroundColor: C.sand }]}>
      <View style={S.icon}><Pixel name={icon} size={18} /></View><Text look="label" style={{ flex: 1 }}>{label}</Text>{note ? <Text look="note">{note}</Text> : null}
    </Pressable>
  );
  const recent = gallery?.creations.filter((c) => c.url).slice(0, RECENT) ?? [];
  return (
    <View style={S.all} accessibilityViewIsModal onAccessibilityEscape={onClose}>
      <Animated.View entering={FadeIn.duration(MS)} exiting={FadeOut.duration(MS)} style={S.behind}><Pressable accessibilityRole="button" accessibilityLabel="Close the menu" style={{ flex: 1 }} onPress={onClose} /></Animated.View>
      <Animated.View entering={SlideInLeft.duration(MS)} exiting={SlideOutLeft.duration(MS)} style={[S.side, { paddingTop: top + 8, paddingBottom: bottom + 8 }]}>
        <View style={S.brand}><Pixel name="mark" size={26} /><Text style={S.name}>Libertino</Text></View>
        {link('pen', 'New chat', () => { onNew(); onClose(); })}
        {link('picture', 'Gallery', () => go('/gallery'))}
        {link('talk', 'Social', () => go('/social'))}
        <ScrollView style={{ flex: 1 }} contentContainerStyle={S.recent}>
          {recent.length > 0 ? <Text look="note" style={{ width: '100%' }}>Made lately</Text> : null}
          {recent.map((c) => (
            <Pressable key={c.id} accessibilityRole="button" accessibilityLabel={nameOf(c)} onPress={() => go({ pathname: '/creation/[id]', params: { id: c.id } })} style={({ pressed }) => [S.tile, pressed && { opacity: 0.8 }]}>
              <View style={S.fill} pointerEvents="none">{c.kind === 'video' ? <Still url={c.url!} /> : <Image source={c.kind === 'image' ? c.url : SCENES[c.kind]} style={S.fill} contentFit="cover" />}</View>
              {c.kind === 'image' ? null : <View style={S.badge}><Pixel name={ICONS[c.kind]} size={10} /></View>}
            </Pressable>
          ))}
        </ScrollView>
        {signedIn ? (
          <View style={S.foot}>
            {link('spark', 'Credits', () => go('/credits'), info ? credits(info.credits) : undefined)}
            {link('more', 'Account and help', () => go('/you'))}
          </View>
        ) : (
          <View style={S.foot}>
            {link('more', 'Help and terms', () => go('/you'))}
            <Button label="Log in" style={S.login} onPress={() => go('/login')} />
          </View>
        )}
      </Animated.View>
    </View>
  );
}

const S = StyleSheet.create({
  all: { position: 'absolute', inset: 0, zIndex: 10 },
  behind: { position: 'absolute', inset: 0, backgroundColor: 'rgba(23,22,28,0.4)' },
  side: { position: 'absolute', top: 0, bottom: 0, left: 0, width: '82%', maxWidth: 340, backgroundColor: C.paper },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: SIDE, height: 52 },
  name: { fontFamily: F.head, fontSize: 22, lineHeight: 28, letterSpacing: -0.5, color: C.ink },
  link: { minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: SIDE },
  icon: { width: 22, alignItems: 'center' },
  recent: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: SIDE, paddingVertical: 14 },
  tile: { width: '31.5%', aspectRatio: 1, borderRadius: 10, overflow: 'hidden', backgroundColor: C.sand },
  fill: { position: 'absolute', inset: 0, width: '100%', height: '100%' },
  badge: { position: 'absolute', left: 5, bottom: 5, padding: 5, borderRadius: 6, backgroundColor: C.paper },
  foot: { borderTopWidth: 1, borderColor: C.line, paddingTop: 4 },
  login: { marginHorizontal: SIDE, marginTop: 6 },
});
