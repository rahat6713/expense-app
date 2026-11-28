import {useTranslation} from 'react-i18next';
import React, {useEffect, useState} from 'react';
import {
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from 'react-native';
import {useSelector} from 'react-redux';
import {api} from '../api/client';
import {Action, Field, errorMessage, styles} from '../components/Forms';
import {WorkerPhoto} from '../components/Media';
import {WorkerForm} from '../components/WorkerForm';
import {RootState} from '../store/store';

export function showCredentials(record: any) {
  Alert.alert(
    'Temporary credentials',
    `Employee ID: ${record.employeeId}\nTemporary password: ${record.temporaryPassword}`,
  );
}

export default function WorkersScreen({route, navigation}: any) {
  const {t} = useTranslation();
  const admin = useSelector(
    (state: RootState) => state.auth.user?.role === 'ADMIN',
  );
  const [items, setItems] = useState<any[]>([]);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<any>();
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  async function load(search: string, targetPage: number) {
    setRefreshing(true);
    setError('');
    try {
      const response = await api.get('/workers', {
        params: {search, page: targetPage, limit: 25},
      });
      setItems(response.data.data);
      setPages(response.data.meta?.pages ?? 1);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    const timer = setTimeout(() => load(query, page), 250);
    return () => clearTimeout(timer);
  }, [query, page]);

  useEffect(() => {
    if (route.params?.create) {
      setEditing({});
      navigation.setParams({create: undefined});
    }
  }, [route.params?.create, navigation]);

  function reset(worker: any) {
    Alert.alert('Reset password', `Reset the password for ${worker.name}?`, [
      {text: 'Cancel', style: 'cancel'},
      {
        text: 'Reset password',
        onPress: async () => {
          try {
            const response = await api.post(
              `/users/${worker.userId}/reset-password`,
            );
            showCredentials({
              ...response.data.data,
              employeeId: `WRK-${worker.workerId.slice(4)}`,
            });
          } catch (e) {
            setError(errorMessage(e));
          }
        },
      },
    ]);
  }

  return (
    <ScrollView
      contentContainerStyle={styles.page}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => load(query, page)}
        />
      }>
      {editing ? (
        <WorkerForm
          allowAccountRoles
          worker={editing._id ? editing : undefined}
          onCancel={() => setEditing(undefined)}
          onSaved={(_, credentials) => {
            setEditing(undefined);
            if (credentials) showCredentials(credentials);
            load(query, page);
          }}
        />
      ) : (
        <>
          <Action
            title={admin ? 'Add account' : 'Add worker'}
            onPress={() => setEditing({})}
            selected
          />
          <Field
            label="Search workers"
            value={query}
            onChangeText={value => {
              setPage(1);
              setQuery(value);
            }}
          />
          {!!error && (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          )}
          {!refreshing && !items.length && (
            <Text style={styles.detail}>
              {t('ui.No workers found.', {defaultValue: 'No workers found.'})}
            </Text>
          )}
          {items.map(worker => (
            <View style={styles.card} key={worker._id}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setEditing(worker)}
                style={{flexDirection: 'row', gap: 12}}>
                <WorkerPhoto
                  id={worker.profilePhotoAttachmentId}
                  name={worker.name}
                />
                <View>
                  <Text style={styles.label}>{worker.name}</Text>
                  <Text style={styles.detail}>
                    {worker.workerId} · {worker.designation}
                  </Text>
                  <Text style={styles.detail}>
                    {worker.assignedForeman?.name} · {worker.accountStatus}
                  </Text>
                </View>
              </Pressable>
              {admin && worker.userId && (
                <Action title="Reset password" onPress={() => reset(worker)} />
              )}
            </View>
          ))}
          {page > 1 && (
            <Action title="Previous page" onPress={() => setPage(page - 1)} />
          )}
          {page < pages && (
            <Action title="Next page" onPress={() => setPage(page + 1)} />
          )}
        </>
      )}
    </ScrollView>
  );
}
