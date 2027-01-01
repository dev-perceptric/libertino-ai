import { TextInput } from 'react-native';
import { C } from '@/lib/theme';

export type WhenProps = { value: Date; from: Date; until: Date; onChange: (at: Date) => void };

// Choosing a time in the browser preview. The iPhone uses its own picker, in When.ios.tsx.
export function When({ value, onChange }: WhenProps) {
  return <TextInput accessibilityLabel="When to post" defaultValue={value.toISOString()} onChangeText={(text) => { const at = new Date(text); if (!Number.isNaN(at.getTime())) onChange(at); }} style={{ minHeight: 48, color: C.ink }} />;
}
