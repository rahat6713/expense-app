import React, {useState} from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  StyleSheet,
  Alert,
} from 'react-native';
import {useTranslation} from 'react-i18next';
import {useDispatch} from 'react-redux';
import {api, saveSession} from '../api/client';
import {setUser} from '../store/store';
import {setLanguage} from '../config/i18n';
export default function LoginScreen() {
  const {t} = useTranslation();
  const d = useDispatch();
  const [id, setId] = useState(''),
    [password, setPassword] = useState(''),
    [busy, setBusy] = useState(false);
  async function login() {
    setBusy(true);
    try {
      const r = await api.post('/auth/login', {identifier: id, password});
      await saveSession(
        r.data.data.accessToken,
        r.data.data.refreshToken,
        r.data.data.user,
      );
      await setLanguage(r.data.data.user.preferredLanguage || 'en');
      d(setUser(r.data.data.user));
    } catch (e: any) {
      Alert.alert(
        t('common.retry'),
        e.response?.data?.error?.message || t('common.offline'),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={s.wrap}>
      <Text style={s.title}>{t('login.title')}</Text>
      <TextInput
        style={s.input}
        placeholder={t('login.identifier')}
        value={id}
        onChangeText={setId}
        autoCapitalize="none"
      />
      <TextInput
        style={s.input}
        placeholder={t('login.password')}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
      />
      <Pressable style={s.button} disabled={busy} onPress={login}>
        <Text style={s.buttonText}>
          {busy ? t('common.loading') : t('login.submit')}
        </Text>
      </Pressable>
      <View style={s.lang}>
        {['en', 'hi', 'zh'].map(x => (
          <Pressable key={x} onPress={() => setLanguage(x)}>
            <Text style={s.langText}>{x.toUpperCase()}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
const s = StyleSheet.create({
  wrap: {
    flex: 1,
    padding: 24,
    justifyContent: 'center',
    backgroundColor: '#F4F7FB',
  },
  title: {fontSize: 28, fontWeight: '800', color: '#13283F', marginBottom: 24},
  input: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    padding: 14,
    backgroundColor: '#FFF',
    marginBottom: 12,
  },
  button: {
    backgroundColor: '#176B87',
    padding: 16,
    borderRadius: 10,
    alignItems: 'center',
  },
  buttonText: {color: '#FFF', fontWeight: '700'},
  lang: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 24,
    marginTop: 20,
  },
  langText: {color: '#176B87', fontWeight: '700'},
});
