import React, {useState} from 'react';
import {Alert, Button, ScrollView, Text, TextInput, View} from 'react-native';
import {useSelector, useDispatch} from 'react-redux';
import {useTranslation} from 'react-i18next';
import {api, clearSession, getSavedSession, saveSession} from '../api/client';
import {setLanguage} from '../config/i18n';
import {RootState, logout, setUser} from '../store/store';

export default function ProfileScreen() {
  const {t} = useTranslation();
  const user = useSelector((state: RootState) => state.auth.user);
  const dispatch = useDispatch();
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNew] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
    } catch (error: any) {
      Alert.alert(
        t('common.retry'),
        error.response?.data?.error?.message ?? t('common.offline'),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView
      contentContainerStyle={{padding: 20, gap: 12}}
      keyboardShouldPersistTaps="handled">
      <Text style={{fontSize: 24, fontWeight: 'bold'}}>{user?.name}</Text>
      <Text>
        {user?.employeeId} · {user?.role}
      </Text>
      {!user?.mustChangePassword && (
        <View style={{flexDirection: 'row', gap: 10}}>
          {Object.entries({en: 'English', hi: 'हिन्दी', zh: '简体中文'}).map(
            ([language, label]) => (
              <Button
                key={language}
                title={label}
                disabled={busy}
                onPress={() =>
                  run(async () => {
                    await api.put('/users/me/language', {language});
                    const current = await getSavedSession();
                    if (!current) return;
                    const updated = {
                      ...current.user,
                      preferredLanguage: language,
                    };
                    await saveSession(
                      current.accessToken,
                      current.refreshToken,
                      updated,
                    );
                    await setLanguage(language);
                    dispatch(setUser(updated));
                  })
                }
              />
            ),
          )}
        </View>
      )}
      <Text style={{fontSize: 18}}>{t('account.changePassword')}</Text>
      <TextInput
        value={currentPassword}
        onChangeText={setCurrent}
        secureTextEntry
        placeholder={t('account.currentPassword')}
      />
      <TextInput
        value={newPassword}
        onChangeText={setNew}
        secureTextEntry
        placeholder={t('account.newPassword')}
      />
      <Button
        title={t('common.save')}
        disabled={busy || !currentPassword || newPassword.length < 8}
        onPress={() =>
          run(async () => {
            const {
              data: {data: session},
            } = await api.post('/auth/change-password', {
              currentPassword,
              newPassword,
            });
            await saveSession(
              session.accessToken,
              session.refreshToken,
              session.user,
            );
            dispatch(setUser(session.user));
            setCurrent('');
            setNew('');
          })
        }
      />
      <Button
        title={t('common.logout')}
        disabled={busy}
        onPress={() =>
          run(async () => {
            await api.post('/auth/logout');
            await clearSession();
            dispatch(logout());
          })
        }
      />
    </ScrollView>
  );
}
