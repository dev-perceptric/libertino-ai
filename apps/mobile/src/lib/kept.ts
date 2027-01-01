import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

// Small yes-or-no answers kept on this phone.
const onWeb = Platform.OS === 'web';
export const hasKept = async (key: string): Promise<boolean> => (onWeb ? localStorage.getItem(key) : await SecureStore.getItemAsync(key).catch(() => null)) === '1';
export const keep = (key: string) => (onWeb ? localStorage.setItem(key, '1') : void SecureStore.setItemAsync(key, '1').catch(() => {}));
