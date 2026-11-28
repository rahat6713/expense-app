import React, {useEffect, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {FlatList, Modal, Text, View} from 'react-native';
import {api} from '../api/client';
import {Action, Field, errorMessage, styles} from './Forms';

export type WorkerFilterValue = {_id: string; name: string};
type WorkerOption = WorkerFilterValue & {
  workerId: string;
  designation?: string;
};

export function WorkerFilter({
  value,
  onChange,
}: {
  value: WorkerFilterValue | null;
  onChange: (value: WorkerFilterValue | null) => void;
}) {
  const {t} = useTranslation();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [items, setItems] = useState<WorkerOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api
        .get('/workers', {
          params: {search, page, limit: 20},
          signal: controller.signal,
        })
        .then(({data}) => {
          if (controller.signal.aborted) return;
          setItems(data.data);
          setPages(data.meta?.pages ?? 1);
        })
        .catch(e => {
          if (!controller.signal.aborted) setError(errorMessage(e));
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, page, search]);

  function select(worker: WorkerFilterValue | null) {
    onChange(worker);
    setOpen(false);
  }

  function requestPage(nextPage: number) {
    setItems([]);
    setError('');
    setLoading(true);
    setPage(nextPage);
  }

  return (
    <>
      <Action
        title={value?.name ?? 'All workers'}
        onPress={() => {
          setSearch('');
          requestPage(1);
          setOpen(true);
        }}
      />
      <Modal
        visible={open}
        animationType="slide"
        onRequestClose={() => setOpen(false)}>
        <View style={[styles.page, {flex: 1}]}>
          <Field
            label="Search workers"
            value={search}
            onChangeText={searchText => {
              if (searchText === search) return;
              setSearch(searchText);
              requestPage(1);
            }}
          />
          <Action
            title="All workers"
            selected={!value}
            onPress={() => select(null)}
          />
          {loading && (
            <Text style={styles.detail}>
              {t('ui.Loading workers…', {defaultValue: 'Loading workers…'})}
            </Text>
          )}
          {!!error && (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          )}
          {!loading && !error && !items.length && (
            <Text style={styles.detail}>
              {t('ui.No workers found.', {defaultValue: 'No workers found.'})}
            </Text>
          )}
          <FlatList
            data={items}
            keyExtractor={item => item._id}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{gap: 8}}
            renderItem={({item}) => (
              <Action
                title={`${item.name} · ${item.workerId}${
                  item.designation ? ` · ${item.designation}` : ''
                }`}
                selected={item._id === value?._id}
                onPress={() => select({_id: item._id, name: item.name})}
              />
            )}
          />
          <View style={styles.options}>
            {page > 1 && (
              <Action
                title="Previous page"
                disabled={loading}
                onPress={() => requestPage(page - 1)}
              />
            )}
            {page < pages && (
              <Action
                title="Next page"
                disabled={loading}
                onPress={() => requestPage(page + 1)}
              />
            )}
            <Action title="Cancel" onPress={() => setOpen(false)} />
          </View>
        </View>
      </Modal>
    </>
  );
}
