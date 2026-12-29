import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Link } from 'expo-router';
import { api, errorText } from '@/lib/api';
import { useSession } from '@/lib/session';
import { AreaInput, areaPayload, type AreaOption } from '@/components/area-input';
import { AuthShell, Body, Button, Card, ErrorNote, Input } from '@/components/ui';
import { color, font } from '@/theme';

interface Biz { id: string; business_name: string }

export default function Signup() {
  const { signUp } = useSession();
  const [areas, setAreas] = useState<AreaOption[]>([]);
  const [find, setFind] = useState('');
  const [matches, setMatches] = useState<Biz[]>([]);
  const [claim, setClaim] = useState<Biz | null>(null);
  const [newName, setNewName] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [address, setAddress] = useState('');
  const [areaText, setAreaText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { void api<{ data: AreaOption[] }>('areas', { auth: false }).then((r) => setAreas(r.data)).catch(() => undefined); }, []);
  useEffect(() => {
    if (claim || find.trim().length < 2) { setMatches([]); return; }
    const t = setTimeout(() => { void api<{ data: Biz[] }>(`auth/signup/businesses?q=${encodeURIComponent(find.trim())}`, { auth: false }).then((r) => setMatches(r.data)).catch(() => undefined); }, 300);
    return () => clearTimeout(t);
  }, [find, claim]);

  const businessOk = claim || newName.trim().length >= 2;
  const area = areaPayload(areas, areaText);
  const ready = businessOk && fullName.trim().length >= 2 && phone.trim() && password.length >= 8 && address.trim().length >= 5 && !!area;

  async function submit() {
    if (!area) return;
    setBusy(true);
    setError(null);
    try {
      await signUp({
        full_name: fullName.trim(), phone: phone.trim(), password, address: address.trim(), ...area,
        ...(email.trim() ? { email: email.trim() } : {}),
        ...(claim ? { claim_customer_id: claim.id } : { business_name: newName.trim() }),
      });
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }

  return (
    <AuthShell title="Create your account." lead="Our team approves new accounts before you can order. You will be notified.">
      <StatusBar style="light" />
      {error ? <ErrorNote message={error} /> : null}

      <Card>
        <Text style={{ fontFamily: font.bold, fontSize: 18, color: color.navy, marginBottom: 12 }}>Your business</Text>
        {claim ? (
          <View style={{ gap: 8 }}>
            <Body>{claim.business_name}</Body>
            <Button title="Choose a different business" variant="ghost" onPress={() => { setClaim(null); setFind(''); }} />
          </View>
        ) : (
          <View style={{ gap: 12 }}>
            <Input label="Find your business" value={find} onChangeText={setFind} placeholder="Start typing your business name" />
            {matches.map((m) => (
              <Pressable key={m.id} accessibilityRole="button" onPress={() => setClaim(m)} style={{ padding: 14, borderRadius: 14, backgroundColor: color.cream2 }}>
                <Text style={{ fontFamily: font.bold, fontSize: 16, color: color.navy }}>{m.business_name}</Text>
              </Pressable>
            ))}
            <Body muted>Not in the list? Enter the name below and we will add it.</Body>
            <Input label="Business name" value={newName} onChangeText={setNewName} />
          </View>
        )}
      </Card>

      <Input label="Your full name" value={fullName} onChangeText={setFullName} autoComplete="name" />
      <Input label="Phone number" icon="phone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoComplete="tel" placeholder="0803 000 0000" />
      <Input label="Email (optional, for payment receipts)" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" />
      <Input label="Password" icon="lock" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" error={password && password.length < 8 ? 'At least 8 characters with a letter and a number' : null} />
      <Input label="Delivery address" value={address} onChangeText={setAddress} placeholder="Street and landmark" />

      <AreaInput areas={areas} value={areaText} onChangeText={setAreaText} />

      <Button title="Create account" variant="accent" arrow onPress={submit} busy={busy} disabled={!ready} />
      <View style={{ alignItems: 'center' }}><Link href="/login" style={{ fontFamily: font.bold, color: color.brand, padding: 8 }}>I already have an account</Link></View>
    </AuthShell>
  );
}
