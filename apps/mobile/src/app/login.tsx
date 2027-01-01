import { useSignIn, useSignUp } from '@clerk/expo';
import { useSignInWithApple } from '@clerk/expo/apple';
import { useSSO } from '@clerk/expo/experimental';
import * as AppleAuthentication from 'expo-apple-authentication';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, ScrollView, StyleSheet, TextInput } from 'react-native';
import { Button, Pixel, Problem, Text, useTask } from '@/components/ui';
import { HAS_LOGIN, useAccount } from '@/lib/account';
import { C, F, ROUND, SIDE } from '@/lib/theme';

const NO_ACCOUNT = 'form_identifier_not_found';
const must = ({ error }: { error: { message: string } | null }) => { if (error) throw new Error(error.message); };

function AppleLogin({ task }: { task: ReturnType<typeof useTask> }) {
  const { startAppleAuthenticationFlow } = useSignInWithApple();
  const start = () => task.run(async () => {
    const { createdSessionId, setActive } = await startAppleAuthenticationFlow();
    // Nothing comes back when someone closes Apple's sheet.
    if (createdSessionId) await setActive?.({ session: createdSessionId });
  });
  return (
    <AppleAuthentication.AppleAuthenticationButton buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE} buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
      cornerRadius={ROUND} style={S.apple} onPress={() => { if (!task.busy) void start(); }} />
  );
}

function LoginForm() {
  const { signIn } = useSignIn();
  const { signUp } = useSignUp();
  const { startSSOFlow } = useSSO();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  // Which of the two sent the code: a login, or a new account.
  const [sent, setSent] = useState<'in' | 'up' | null>(null);
  const task = useTask();

  const send = () => task.run(async () => {
    const emailAddress = email.trim();
    const { error } = await signIn.emailCode.sendCode({ emailAddress });
    if (error && (error as { code?: string }).code !== NO_ACCOUNT) throw new Error(error.message);
    if (!error) return setSent('in');
    must(await signUp.create({ emailAddress }));
    must(await signUp.verifications.sendEmailCode());
    setSent('up');
  });
  const check = () => task.run(async () => {
    const digits = { code: code.trim() };
    if (sent === 'up') {
      must(await signUp.verifications.verifyEmailCode(digits));
      must(await signUp.finalize());
    } else {
      must(await signIn.emailCode.verifyCode(digits));
      must(await signIn.finalize());
    }
  });
  if (sent) {
    return (
      <>
        <Text>We sent a code to {email.trim()}.</Text>
        <TextInput value={code} onChangeText={setCode} placeholder="6-digit code" accessibilityLabel="Code from the email" placeholderTextColor={C.inkMuted} keyboardType="number-pad" textContentType="oneTimeCode" autoFocus style={S.input} />
        <Problem>{task.problem}</Problem>
        <Button label={task.busy ? 'Checking…' : 'Log in'} disabled={task.busy || code.trim().length < 6} onPress={() => void check()} />
        <Button tone="line" label="Use another email" onPress={() => { setSent(null); setCode(''); }} />
      </>
    );
  }
  return (
    <>
      <TextInput value={email} onChangeText={setEmail} placeholder="Your email" accessibilityLabel="Your email" placeholderTextColor={C.inkMuted} keyboardType="email-address" textContentType="emailAddress" autoCapitalize="none" autoCorrect={false} style={S.input} />
      <Problem>{task.problem}</Problem>
      <Button label={task.busy ? 'One moment…' : 'Email me a code'} disabled={task.busy || !email.includes('@')} onPress={() => void send()} />
      {Platform.OS === 'ios' ? <AppleLogin task={task} /> : null}
      <Button tone="line" label="Continue with Google" disabled={task.busy} onPress={() => void task.run(() => startSSOFlow({ strategy: 'oauth_google' }))} />
    </>
  );
}

export default function Login() {
  const router = useRouter();
  const signedIn = useAccount().status === 'signed-in';
  useEffect(() => { if (!signedIn) return; if (router.canGoBack()) router.back(); else router.replace('/'); }, [signedIn, router]);
  return (
    <ScrollView contentContainerStyle={S.page} keyboardShouldPersistTaps="handled">
      <Pixel name="torch" size={40} />
      <Text look="title">Good to see you</Text>
      <Text>Log in or make an account with your email. There’s no password to remember.</Text>
      {HAS_LOGIN ? <LoginForm /> : <Text>Login isn’t set up in this build.</Text>}
    </ScrollView>
  );
}
const S = StyleSheet.create({
  apple: { height: 52 },
  page: { gap: 16, padding: SIDE + 6, paddingTop: 32 },
  input: { minHeight: 52, paddingHorizontal: 14, borderWidth: 1, borderColor: C.lineStrong, borderRadius: ROUND, backgroundColor: C.white, fontFamily: F.body, fontSize: 17, color: C.ink },
});
