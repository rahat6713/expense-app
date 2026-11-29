import React, {useEffect, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {api} from '../api/client';
import {Action, Field, errorMessage, styles as formStyles} from './Forms';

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
  return (
    <WorkerPicker
      values={value ? [value] : []}
      onChange={values => onChange(values[0] ?? null)}
    />
  );
}

export function WorkerMultiSelect({
  values,
  onChange,
  disabled,
}: {
  values: WorkerFilterValue[];
  onChange: (values: WorkerFilterValue[]) => void;
  disabled?: boolean;
}) {
  return (
    <WorkerPicker
      values={values}
      onChange={onChange}
      multiple
      disabled={disabled}
    />
  );
}

function WorkerPicker({
  values,
  onChange,
  multiple = false,
  disabled,
}: {
  values: WorkerFilterValue[];
  onChange: (values: WorkerFilterValue[]) => void;
  multiple?: boolean;
  disabled?: boolean;
}) {
  const {t} = useTranslation();
  const [draft, setDraft] = useState<WorkerFilterValue[]>([]);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [items, setItems] = useState<WorkerOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const serverSearch = multiple ? '' : search;
  const serverPage = multiple ? 1 : page;

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    async function load() {
      try {
        const limit = multiple ? 100 : 20;
        const fetchPage = (pageNumber: number) =>
          api.get('/workers', {
            params: {search: serverSearch, page: pageNumber, limit},
            signal: controller.signal,
          });
        const {data} = await fetchPage(serverPage);
        const totalPages = data.meta?.pages ?? 1;
        if (!multiple) {
          if (!controller.signal.aborted) {
            setItems(data.data);
            setPages(totalPages);
          }
          return;
        }

        const workers = new Map<string, WorkerOption>();
        for (const worker of data.data as WorkerOption[])
          workers.set(worker._id, worker);
        for (
          let nextPage = 2;
          nextPage <= totalPages && !controller.signal.aborted;
          nextPage++
        ) {
          const response = await fetchPage(nextPage);
          for (const worker of response.data.data as WorkerOption[])
            workers.set(worker._id, worker);
        }
        if (!controller.signal.aborted)
          setItems(
            [...workers.values()].sort(
              (a, b) =>
                a.name.localeCompare(b.name) ||
                a.workerId.localeCompare(b.workerId),
            ),
          );
      } catch (e) {
        if (!controller.signal.aborted) setError(errorMessage(e));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    const timer = setTimeout(load, multiple ? 0 : 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, multiple, serverPage, serverSearch]);

  function select(worker: WorkerFilterValue | null) {
    onChange(worker ? [worker] : []);
    setOpen(false);
  }

  function toggle(worker: WorkerFilterValue) {
    setDraft(previous =>
      previous.some(item => item._id === worker._id)
        ? previous.filter(item => item._id !== worker._id)
        : [...previous, {_id: worker._id, name: worker.name}],
    );
  }

  function requestPage(nextPage: number) {
    setItems([]);
    setError('');
    setLoading(true);
    setPage(nextPage);
  }

  function renderWorker(item: WorkerOption) {
    const label = `${item.name} · ${item.workerId}${
      item.designation ? ` · ${item.designation}` : ''
    }`;
    if (!multiple) {
      return (
        <Action
          title={label}
          selected={item._id === values[0]?._id}
          onPress={() => select({_id: item._id, name: item.name})}
        />
      );
    }
    const checked = draft.some(worker => worker._id === item._id);
    return (
      <Pressable
        key={item._id}
        accessibilityRole="checkbox"
        accessibilityLabel={label}
        accessibilityState={{checked}}
        onPress={() => toggle(item)}
        style={checklistStyles.row}>
        <View style={[checklistStyles.box, checked && checklistStyles.checked]}>
          {checked && <Text style={checklistStyles.tick}>✓</Text>}
        </View>
        <View style={{flex: 1}}>
          <Text style={formStyles.label}>{item.name}</Text>
          <Text style={formStyles.detail}>
            {item.workerId}
            {item.designation ? ` · ${item.designation}` : ''}
          </Text>
        </View>
      </Pressable>
    );
  }

  const searchField = (
    <Field
      label="Search workers"
      value={search}
      onChangeText={searchText => {
        if (searchText === search) return;
        setSearch(searchText);
        requestPage(1);
      }}
    />
  );
  const feedback = loading ? (
    <Text style={formStyles.detail}>
      {t('ui.Loading workers…', {defaultValue: 'Loading workers…'})}
    </Text>
  ) : error ? (
    <Text accessibilityRole="alert" style={formStyles.error}>
      {error}
    </Text>
  ) : !items.length ? (
    <Text style={formStyles.detail}>
      {t('ui.No workers found.', {defaultValue: 'No workers found.'})}
    </Text>
  ) : null;
  const footer = (
    <View style={formStyles.options}>
      {!multiple && page > 1 && (
        <Action
          title="Previous page"
          disabled={loading}
          onPress={() => requestPage(page - 1)}
        />
      )}
      {!multiple && page < pages && (
        <Action
          title="Next page"
          disabled={loading}
          onPress={() => requestPage(page + 1)}
        />
      )}
      {multiple && (
        <Action
          title="Done"
          selected
          onPress={() => {
            onChange(draft);
            setOpen(false);
          }}
        />
      )}
      <Action title="Cancel" onPress={() => setOpen(false)} />
    </View>
  );

  return (
    <>
      <Action
        title={
          multiple
            ? t('ui.Select present workers', {
                defaultValue: 'Select present workers (optional)',
              }) +
              (values.length ? ` · ${values.length}` : '') +
              (open ? ' ▴' : ' ▾')
            : values[0]?.name ?? 'All workers'
        }
        disabled={disabled}
        onPress={() => {
          if (open) {
            setOpen(false);
            return;
          }
          setDraft(values);
          setSearch('');
          requestPage(1);
          setOpen(true);
        }}
      />
      {multiple ? (
        open && (
          <View style={formStyles.card}>
            <Text style={formStyles.detail}>
              {t('ui.Attendance selection help', {
                defaultValue:
                  'Check the workers who were present. Leave everyone unchecked to upload the photo without marking attendance.',
              })}
            </Text>
            {feedback}
            {!!items.length && (
              <ScrollView
                nestedScrollEnabled
                keyboardShouldPersistTaps="handled"
                style={checklistStyles.list}>
                {items.map(renderWorker)}
              </ScrollView>
            )}
            {footer}
          </View>
        )
      ) : (
        <Modal
          visible={open}
          animationType="slide"
          onRequestClose={() => setOpen(false)}>
          <View style={[formStyles.page, {flex: 1}]}>
            {searchField}
            <Action
              title="All workers"
              selected={!values.length}
              onPress={() => select(null)}
            />
            {feedback}
            <FlatList
              data={items}
              keyExtractor={item => item._id}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{gap: 8}}
              renderItem={({item}) => renderWorker(item)}
            />
            {footer}
          </View>
        </Modal>
      )}
    </>
  );
}

const checklistStyles = StyleSheet.create({
  list: {
    maxHeight: 260,
    borderWidth: 1,
    borderColor: '#DBEAF2',
    borderRadius: 8,
  },
  row: {
    minHeight: 44,
    paddingHorizontal: 10,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#DBEAF2',
  },
  box: {
    width: 18,
    height: 18,
    borderWidth: 1,
    borderColor: '#8292A5',
    borderRadius: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checked: {backgroundColor: '#176B87', borderColor: '#176B87'},
  tick: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '700',
    includeFontPadding: false,
  },
});
