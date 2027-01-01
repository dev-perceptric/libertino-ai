import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Linking, Platform } from 'react-native';

// Opens the phone's own share sheet, which also saves to Photos.
export const share = async (url: string) => {
  if (Platform.OS === 'web') return void Linking.openURL(`${url}?download`);
  const file = await File.downloadFileAsync(url, Paths.cache, { idempotent: true });
  await Sharing.shareAsync(file.uri);
};
