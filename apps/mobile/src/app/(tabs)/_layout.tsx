import { Tabs } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Pixel } from '@/components/ui';
import { C, F } from '@/lib/theme';

const TABS = [['index', 'Home', 'mark'], ['make', 'Create', 'plus'], ['gallery', 'Gallery', 'picture'], ['social', 'Social', 'talk'], ['you', 'You', 'menu']] as const;

const HEIGHT = 58;

export default function TabsLayout() {
  const { bottom } = useSafeAreaInsets();
  return (
    <Tabs screenOptions={{ headerShown: false, tabBarActiveTintColor: C.ink, tabBarInactiveTintColor: C.inkMuted, tabBarLabelStyle: { fontFamily: F.strong, fontSize: 12 }, tabBarStyle: { height: HEIGHT + bottom, paddingTop: 5, backgroundColor: C.paper, borderTopColor: C.line }, sceneStyle: { backgroundColor: C.paper } }}>
      {TABS.map(([name, title, icon]) => <Tabs.Screen key={name} name={name} options={{ title, tabBarIcon: ({ color }) => <Pixel name={icon} size={20} color={String(color)} /> }} />)}
    </Tabs>
  );
}
