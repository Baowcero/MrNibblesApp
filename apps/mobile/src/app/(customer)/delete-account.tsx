import { useState } from 'react';
import { Alert, View } from 'react-native';
import { errorText } from '@/lib/api';
import { useSession } from '@/lib/session';
import { Body, Button, Card, ErrorNote, H1, H2, Input, Screen, TopBar } from '@/components/ui';

export default function DeleteAccount() {
  const { deleteAccount } = useSession();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = () =>
    Alert.alert('Delete your account?', 'This cannot be undone. You will be signed out and will not be able to log in again.', [
      { text: 'Keep my account', style: 'cancel' },
      {
        text: 'Delete account',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          setError(null);
          try {
            await deleteAccount(password); // signs out on success
          } catch (e) {
            setError(errorText(e));
            setBusy(false);
          }
        },
      },
    ]);

  return (
    <Screen footer={<Button title="Delete my account" variant="dark" onPress={confirm} busy={busy} disabled={password.length === 0} />}>
      <TopBar />
      <H1>Delete account</H1>
      {error ? <ErrorNote message={error} /> : null}
      <Card tone="warn" style={{ gap: 8 }}>
        <H2>What happens</H2>
        <Body>Your name, phone number, email and saved addresses are removed, and you are signed out on every phone. You will not be able to log in to this account again.</Body>
        <Body>Orders that have not been paid are cancelled. We keep a record of past orders and payments, without your personal details, because we must keep our sales records.</Body>
        <Body>If you have a paid order that is not finished yet, wait until it is delivered or collected first.</Body>
      </Card>
      <View style={{ gap: 6 }}>
        <Input label="Enter your password to confirm" icon="lock" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" textContentType="password" />
      </View>
    </Screen>
  );
}
