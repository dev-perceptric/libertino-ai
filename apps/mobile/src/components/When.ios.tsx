import DateTimePicker from '@react-native-community/datetimepicker';
import { View } from 'react-native';
import { C } from '@/lib/theme';
import type { WhenProps } from './When';

export function When({ value, from, until, onChange }: WhenProps) {
  return (
    <View style={{ alignItems: 'flex-start' }}>
      <DateTimePicker accessibilityLabel="When to post" mode="datetime" display="compact" themeVariant="light" accentColor={C.blue} value={value} minimumDate={from} maximumDate={until} onValueChange={(_event, at) => onChange(at)} />
    </View>
  );
}
