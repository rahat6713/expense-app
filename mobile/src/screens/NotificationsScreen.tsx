import {useTranslation} from 'react-i18next';
import React, {useCallback, useEffect, useState} from 'react';
import {
  AppState,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
} from 'react-native';
import {useIsFocused} from '@react-navigation/native';
import {api} from '../api/client';
import {Action, errorMessage, styles} from '../components/Forms';

export default function NotificationsScreen({navigation}: any) {
  const {t} = useTranslation();
  const focused = useIsFocused();
  const [items, setItems] = useState<any[]>([]);
  const [unread, setUnread] = useState(0);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = useCallback(async (task: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await task();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }, []);

  const load = useCallback(async (target: number) => {
    const response = await api.get('/notifications', {params: {page: target}});
    setItems(response.data.data);
    setUnread(response.data.meta.unread);
    setTotal(response.data.meta.total);
    setPage(target);
  }, []);

  useEffect(() => {
    if (!focused) return;
    run(() => load(1));
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') run(() => load(1));
    });
    const timer = setInterval(() => {
      if (AppState.currentState === 'active')
        load(1).catch(e => setError(errorMessage(e)));
    }, 60000);
    return () => {
      subscription.remove();
      clearInterval(timer);
    };
  }, [focused, load, run]);

  return (
    <ScrollView
      contentContainerStyle={styles.page}
      refreshControl={
        <RefreshControl
          refreshing={busy}
          onRefresh={() => run(() => load(page))}
        />
      }>
      <Text style={styles.title}>
        {t('ui.Unread notifications', {defaultValue: 'Unread notifications'})} ·{' '}
        {unread}
      </Text>
      <Action
        title="Mark all as read"
        disabled={busy || unread === 0}
        onPress={() =>
          run(async () => {
            await api.post('/notifications/read-all');
            await load(page);
          })
        }
      />
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      {!busy && !items.length && (
        <Text style={styles.detail}>
          {t('ui.No notifications.', {defaultValue: 'No notifications.'})}
        </Text>
      )}
      {items.map(item => (
        <Pressable
          key={item._id}
          accessibilityRole="button"
          style={[
            styles.card,
            !item.read && {borderLeftColor: '#176B87', borderLeftWidth: 4},
          ]}
          onPress={() =>
            run(async () => {
              if (!item.read) await api.post(`/notifications/${item._id}/read`);
              await load(page);
              if (item.relatedEntityType === 'COMPLAINT')
                navigation.navigate('Complaints', {id: item.relatedEntityId});
              if (
                item.relatedEntityType === 'WORKER_TRANSACTION' &&
                item.type !== 'TRANSACTION_REMOVED'
              ) {
                navigation.navigate('Payments', {id: item.relatedEntityId});
              }
            })
          }>
          <Text style={styles.label}>{item.title}</Text>
          <Text style={styles.detail}>{item.body}</Text>
          <Text style={styles.detail}>
            {new Date(item.createdAt).toLocaleString()}
          </Text>
        </Pressable>
      ))}
      {page > 1 && (
        <Action
          title="Previous page"
          disabled={busy}
          onPress={() => run(() => load(page - 1))}
        />
      )}
      {page * 20 < total && (
        <Action
          title="Next page"
          disabled={busy}
          onPress={() => run(() => load(page + 1))}
        />
      )}
    </ScrollView>
  );
}
