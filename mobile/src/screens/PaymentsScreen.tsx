import {useTranslation} from 'react-i18next';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from 'react-native';
import {useSelector} from 'react-redux';
import {api} from '../api/client';
import {
  Action,
  DateField,
  Field,
  Options,
  confirm,
  displayCode,
  errorMessage,
  minorUnits,
  styles,
} from '../components/Forms';
import {
  Attachment,
  FilePicker,
  LocalFile,
  WorkerPhoto,
  uploadMedia,
} from '../components/Media';
import {ReportExport} from '../components/ReportExport';
import {WorkerFilter, WorkerFilterValue} from '../components/WorkerFilter';
import {WorkerForm} from '../components/WorkerForm';
import {RootState} from '../store/store';
import {showCredentials} from './WorkersScreen';

const methods = ['CASH', 'BANK_TRANSFER', 'ONLINE_PAYMENT', 'CHEQUE', 'OTHER'];
const types = [
  'DIRECT_PAYMENT',
  'WORKER_EXPENSE',
  'REIMBURSEMENT',
  'DEDUCTION',
];
const choices = (values: string[]) =>
  values.map(key => ({key, label: displayCode(key)}));

function FinancialForm({
  general,
  record,
  onCancel,
  onSaved,
}: {
  general: boolean;
  record?: any;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const {t} = useTranslation();
  const [worker, setWorker] = useState(record?.workerId);
  const [workerMode, setWorkerMode] = useState<'search' | 'create'>();
  const [search, setSearch] = useState('');
  const [workers, setWorkers] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [category, setCategory] = useState(
    record?.category ?? (general ? 'MISCELLANEOUS' : 'OTHER'),
  );
  const [type, setType] = useState(record?.transactionType ?? 'DIRECT_PAYMENT');
  const [amount, setAmount] = useState(
    record ? (record.amountMinor / 100).toFixed(2) : '',
  );
  const [currency, setCurrency] = useState<string>(record?.currency ?? '');
  const [method, setMethod] = useState(record?.paymentMethod ?? 'CASH');
  const [date, setDate] = useState(
    record?.expenseDate ?? record?.paymentDate ?? new Date().toISOString(),
  );
  const [title, setTitle] = useState(record?.title ?? '');
  const [description, setDescription] = useState(record?.description ?? '');
  const [vendor, setVendor] = useState(record?.supplierName ?? '');
  const [reference, setReference] = useState(
    record?.invoiceNumber ?? record?.referenceNumber ?? '',
  );
  const [reason, setReason] = useState('');
  const [files, setFiles] = useState<LocalFile[]>([]);
  const [saved, setSaved] = useState<string>();
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const uploader = useRef<AbortController>();
  const key = useRef(
    `${Date.now()}-${Math.random().toString(36).slice(2)}`,
  ).current;

  useEffect(() => {
    api
      .get('/categories', {params: {type: general ? 'GENERAL' : 'WORKER'}})
      .then(r => setCategories(r.data.data))
      .catch(e => setError(errorMessage(e)));
    if (!record)
      api
        .get('/dashboard')
        .then(r =>
          setCurrency(previous => previous || r.data.data.defaultCurrency),
        )
        .catch(e => setError(errorMessage(e)));
  }, [general, record]);

  useEffect(() => {
    if (workerMode !== 'search') return;
    let active = true;
    const timer = setTimeout(
      () =>
        api
          .get('/workers', {params: {search, limit: 100}})
          .then(response => {
            if (active)
              setWorkers(
                response.data.data.filter(
                  (person: any) => person.accountStatus === 'ACTIVE',
                ),
              );
          })
          .catch(e => {
            if (active) setError(errorMessage(e));
          }),
      200,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [search, workerMode]);

  async function submit() {
    setBusy(true);
    setError('');
    try {
      let id = saved;
      if (!id) {
        const amountMinor = minorUnits(amount);
        const timestamp = new Date(date).toISOString();
        const common = {
          amountMinor,
          currency: currency.trim().toUpperCase() || undefined,
          category,
          paymentMethod: method,
          description,
          reason,
        };
        const payload = general
          ? {
              ...common,
              title: title.trim() || 'General expense',
              expenseDate: timestamp,
              supplierName: vendor,
              invoiceNumber: reference,
            }
          : {
              ...common,
              workerId: worker._id,
              transactionType: type,
              paymentDate: timestamp,
              referenceNumber: reference,
            };
        const path = general ? '/general-expenses' : '/transactions';
        const response = record
          ? await api.put(`${path}/${record._id}`, payload)
          : await api.post(path, {...payload, idempotencyKey: key});
        id = response.data.data._id as string;
        setSaved(id);
      }
      uploader.current = new AbortController();
      for (const file of files) {
        setProgress(0);
        await uploadMedia(
          file,
          general ? 'GENERAL_EXPENSE' : 'WORKER_TRANSACTION',
          id,
          setProgress,
          uploader.current.signal,
        );
        setFiles(previous => previous.filter(item => item !== file));
      }
      onSaved();
    } catch (e) {
      setError(
        uploader.current?.signal.aborted
          ? 'Upload canceled. The financial record is saved.'
          : errorMessage(e),
      );
    } finally {
      uploader.current = undefined;
      setBusy(false);
    }
  }

  if (workerMode === 'create')
    return (
      <WorkerForm
        onCancel={() => setWorkerMode('search')}
        onSaved={(newWorker, credentials) => {
          setWorker(newWorker);
          setWorkerMode(undefined);
          if (credentials) showCredentials(credentials);
        }}
      />
    );
  if (workerMode === 'search')
    return (
      <View style={styles.card}>
        <Field label="Search workers" value={search} onChangeText={setSearch} />
        <Action
          title="Add new worker"
          onPress={() => setWorkerMode('create')}
        />
        {!!error && <Text style={styles.error}>{error}</Text>}
        {workers.map(person => (
          <Pressable
            accessibilityRole="button"
            key={person._id}
            style={{flexDirection: 'row', gap: 10}}
            onPress={() => {
              setWorker(person);
              setWorkerMode(undefined);
            }}>
            <WorkerPhoto
              id={person.profilePhotoAttachmentId}
              name={person.name}
            />
            <View>
              <Text style={styles.label}>{person.name}</Text>
              <Text style={styles.detail}>
                {person.workerId} · {person.designation}
              </Text>
            </View>
          </Pressable>
        ))}
        <Action
          title="Back to transaction"
          onPress={() => setWorkerMode(undefined)}
        />
      </View>
    );

  return (
    <View style={styles.card}>
      <Text style={styles.title}>
        {record
          ? t('ui.Edit', {defaultValue: 'Edit'})
          : t(
              general ? 'ui.Add general expense' : 'ui.Add worker transaction',
              {
                defaultValue: general
                  ? 'Add general expense'
                  : 'Add worker transaction',
              },
            )}
      </Text>
      {!saved && (
        <>
          {general ? (
            <Field
              label="Expense title (optional)"
              value={title}
              onChangeText={setTitle}
            />
          ) : (
            <Action
              title={worker?.name ?? 'Select worker'}
              onPress={() => setWorkerMode('search')}
              disabled={!!record}
            />
          )}
          {!general && (
            <Options
              label="Transaction type"
              options={choices(types)}
              value={type}
              choose={setType}
            />
          )}
          <Options
            label="Category"
            options={categories.map(c => ({key: c.code, label: c.name}))}
            value={category}
            choose={setCategory}
          />
          <Options
            label="Payment method"
            options={choices(methods)}
            value={method}
            choose={setMethod}
          />
          <Field
            label="Amount"
            keyboardType="decimal-pad"
            value={amount}
            onChangeText={setAmount}
          />
          <Field
            label="Currency code"
            autoCapitalize="characters"
            maxLength={3}
            value={currency}
            onChangeText={setCurrency}
          />
          <DateField
            label="Date and time"
            value={date}
            onChange={setDate}
            includeTime
          />
          <Field
            label="Description (optional)"
            multiline
            value={description}
            onChangeText={setDescription}
          />
          {general && (
            <Field
              label="Supplier or vendor"
              value={vendor}
              onChangeText={setVendor}
            />
          )}
          <Field
            label={
              general
                ? 'Invoice number (optional)'
                : 'Reference number (optional)'
            }
            value={reference}
            onChangeText={setReference}
          />
          {record && (
            <Field
              label="Reason for editing"
              value={reason}
              onChangeText={setReason}
            />
          )}
        </>
      )}
      {!general && !worker && !saved && (
        <Text style={styles.detail}>
          {t('ui.Select worker to save payment', {
            defaultValue: 'Select a worker to save this payment.',
          })}
        </Text>
      )}
      <Text style={styles.detail}>
        {t('ui.Attachments optional', {
          defaultValue: 'Attachments are optional.',
        })}
      </Text>
      <FilePicker files={files} setFiles={setFiles} disabled={busy} />
      {busy && files.length > 0 && (
        <Text accessibilityLiveRegion="polite" style={styles.detail}>
          Uploading · {progress}%
        </Text>
      )}
      {busy && saved && files.length > 0 && (
        <Action
          title="Cancel upload"
          onPress={() => uploader.current?.abort()}
        />
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      <Action
        title={busy ? 'Saving…' : saved ? 'Retry attachments' : 'Save'}
        selected
        onPress={submit}
        disabled={
          busy ||
          (!saved &&
            (!amount.trim() ||
              !date ||
              (!general && !worker) ||
              (!!record && !reason.trim())))
        }
      />
      <Action
        title={saved ? 'Finish' : 'Cancel'}
        disabled={busy}
        onPress={saved ? onSaved : onCancel}
      />
    </View>
  );
}

export default function PaymentsScreen({
  route,
  navigation,
  general = false,
}: any) {
  const {t, i18n} = useTranslation();
  const user = useSelector((state: RootState) => state.auth.user);
  const path = general ? '/general-expenses' : '/transactions';
  const canCreate =
    user?.role === 'ADMIN' || (!general && user?.role === 'FOREMAN');
  const canFilterWorker = !general && user?.role === 'ADMIN';
  const [workerFilter, setWorkerFilter] = useState<WorkerFilterValue | null>(
    null,
  );
  const [items, setItems] = useState<any[]>([]);
  const [detail, setDetail] = useState<any>();
  const [form, setForm] = useState<'create' | 'edit'>();
  const [reason, setReason] = useState('');
  const [removed, setRemoved] = useState(false);
  const [method, setMethod] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [search, setSearch] = useState('');
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  const [month, setMonth] = useState('');
  const [monthPickerOpen, setMonthPickerOpen] = useState(false);
  const [pickerYear, setPickerYear] = useState(new Date().getFullYear());
  const monthFormatter = new Intl.DateTimeFormat(i18n.resolvedLanguage, {
    month: 'long',
    timeZone: 'UTC',
  });
  const [startDate, setStart] = useState('');
  const [endDate, setEnd] = useState('');
  const [category, setCategory] = useState('');
  const [categories, setCategories] = useState<any[]>([]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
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

  const [appliedFilters, setAppliedFilters] = useState<{
    startDate?: string;
    endDate?: string;
    [key: string]: unknown;
  }>({});
  const load = useCallback(
    (targetPage: number) =>
      run(async () => {
        const params = {
          ...appliedFilters,
          worker: workerFilter?._id,
          page: targetPage,
          limit: 25,
          status: removed ? 'REMOVED' : undefined,
        };
        const response = await api.get(path, {params});
        setPage(targetPage);
        setItems(response.data.data);
        setPages(response.data.meta?.pages ?? 1);
      }),
    [appliedFilters, path, removed, run, workerFilter?._id],
  );

  function selectMonth(index: number) {
    const selected = `${pickerYear}-${String(index + 1).padStart(2, '0')}`;
    const lastDay = new Date(Date.UTC(pickerYear, index + 1, 0)).getUTCDate();
    const startDate = `${selected}-01`;
    const endDate = `${selected}-${lastDay}`;
    setMonth(selected);
    setStart(startDate);
    setEnd(endDate);
    setAppliedFilters(previous => ({...previous, startDate, endDate}));
    setMonthPickerOpen(false);
  }

  function clearMonth() {
    setMonth('');
    setStart('');
    setEnd('');
    setAppliedFilters(previous => ({
      ...previous,
      startDate: undefined,
      endDate: undefined,
    }));
    setMonthPickerOpen(false);
  }

  function applyFilters() {
    try {
      setAppliedFilters({
        paymentMethod: method || undefined,
        category: category || undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        search: search || undefined,
        type: typeFilter || undefined,
        minMinor: min ? minorUnits(min) : undefined,
        maxMinor: max ? minorUnits(max) : undefined,
      });
    } catch (error) {
      setError(errorMessage(error));
    }
  }

  useEffect(() => {
    api
      .get('/categories', {params: {type: general ? 'GENERAL' : 'WORKER'}})
      .then(r => setCategories(r.data.data))
      .catch(e => setError(errorMessage(e)));
  }, [general]);
  useEffect(() => {
    load(1);
  }, [load]);

  useEffect(() => {
    const requested = route.params?.workerFilter;
    if (!canFilterWorker || requested === undefined) return;
    setWorkerFilter(requested);
    setForm(undefined);
    setDetail(undefined);
    navigation.setParams({workerFilter: undefined});
  }, [canFilterWorker, navigation, route.params?.workerFilter]);

  useEffect(() => {
    if (route.params?.create && canCreate) setForm('create');
    if (route.params?.id && !general) {
      const id = route.params.id;
      run(async () => {
        setDetail((await api.get(`/transactions/${id}`)).data.data);
      });
    }
    if (route.params?.id || route.params?.create)
      navigation.setParams({id: undefined, create: undefined});
  }, [
    route.params?.id,
    route.params?.create,
    general,
    canCreate,
    navigation,
    run,
  ]);

  function finish() {
    setForm(undefined);
    setDetail(undefined);
    load(1);
  }

  const editable =
    detail &&
    (user?.role === 'ADMIN' ||
      (user?.role === 'FOREMAN' &&
        user?.id === (detail.createdBy?._id ?? detail.createdBy) &&
        !general));
  return (
    <ScrollView
      contentContainerStyle={styles.page}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        !form && !detail ? (
          <RefreshControl refreshing={busy} onRefresh={() => load(page)} />
        ) : undefined
      }>
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      {form ? (
        <FinancialForm
          general={general}
          record={form === 'edit' ? detail : undefined}
          onCancel={() => setForm(undefined)}
          onSaved={finish}
        />
      ) : detail ? (
        <View style={styles.card}>
          <Action
            title="Back to records"
            onPress={() => {
              setDetail(undefined);
              setReason('');
            }}
          />
          {detail.workerId && (
            <WorkerPhoto
              name={detail.workerId.name}
              id={detail.workerId.profilePhotoAttachmentId}
            />
          )}
          <Text style={styles.title}>
            {detail.workerId?.name ?? detail.title ?? detail.description}
          </Text>
          <Text style={styles.label}>
            {detail.currency} {(detail.amountMinor / 100).toFixed(2)}
          </Text>
          {[
            detail.workerId?.workerId,
            detail.transactionId ?? detail.expenseId,
            detail.transactionType && displayCode(detail.transactionType),
            displayCode(detail.category),
            displayCode(detail.paymentMethod),
            new Date(detail.paymentDate ?? detail.expenseDate).toLocaleString(),
            detail.description,
            detail.supplierName,
            detail.referenceNumber ?? detail.invoiceNumber,
            detail.createdBy?.name &&
              `${detail.createdBy.name} · ${detail.creatorRole}`,
          ]
            .filter(Boolean)
            .map((value, index) => (
              <Text style={styles.detail} key={index}>
                {value}
              </Text>
            ))}
          {detail.attachments?.map((id: string) => (
            <Attachment key={id} id={id} />
          ))}
          {detail.modificationHistory?.map((entry: any) => (
            <Text key={entry._id} style={styles.detail}>
              {displayCode(entry.action)} ·{' '}
              {new Date(entry.at).toLocaleString()} · {entry.reason}
            </Text>
          ))}
          {user?.role === 'WORKER' && (
            <Action
              title="Raise an issue"
              onPress={() =>
                navigation.navigate('Complaints', {transaction: detail._id})
              }
            />
          )}
          {editable && !detail.isDeleted && (
            <Action title="Edit" onPress={() => setForm('edit')} />
          )}
          {editable && (
            <>
              <Field
                label={
                  detail.isDeleted
                    ? 'Reason for restoring'
                    : 'Reason for removing'
                }
                value={reason}
                onChangeText={setReason}
              />
              <Action
                title={detail.isDeleted ? 'Restore' : 'Remove'}
                disabled={busy || !reason.trim()}
                onPress={() => {
                  const action = detail.isDeleted ? 'Restore' : 'Remove';
                  confirm(action, `${action} this financial record?`, () =>
                    run(async () => {
                      await api.post(
                        `${path}/${detail._id}/${action.toLowerCase()}`,
                        {reason},
                      );
                      setReason('');
                      finish();
                    }),
                  );
                }}
              />
            </>
          )}
        </View>
      ) : (
        <>
          {canCreate && (
            <Action
              title={general ? 'Add general expense' : 'Add worker transaction'}
              selected
              onPress={() => setForm('create')}
            />
          )}
          {user?.role === 'ADMIN' && !general && (
            <Action
              title={
                removed
                  ? 'Show active transactions'
                  : 'Show removed transactions'
              }
              onPress={() => setRemoved(!removed)}
            />
          )}
          {canFilterWorker && (
            <WorkerFilter value={workerFilter} onChange={setWorkerFilter} />
          )}
          <View style={styles.card}>
            <Text style={styles.label}>
              {t('ui.Month', {defaultValue: 'Month'})}
            </Text>
            <Action
              title={
                month
                  ? `${monthFormatter.format(
                      new Date(`${month}-01T00:00:00Z`),
                    )} ${month.slice(0, 4)}`
                  : 'All months'
              }
              onPress={() => {
                setPickerYear(
                  month ? Number(month.slice(0, 4)) : new Date().getFullYear(),
                );
                setMonthPickerOpen(true);
              }}
            />
          </View>
          <Modal
            visible={monthPickerOpen}
            animationType="slide"
            onRequestClose={() => setMonthPickerOpen(false)}>
            <ScrollView contentContainerStyle={styles.page}>
              <Text style={styles.title}>
                {t('ui.Select month', {defaultValue: 'Select month'})}
              </Text>
              <View style={styles.options}>
                <Action
                  title="Previous year"
                  onPress={() => setPickerYear(year => year - 1)}
                />
                <Action
                  title="Next year"
                  onPress={() => setPickerYear(year => year + 1)}
                />
              </View>
              <Text style={styles.label}>{pickerYear}</Text>
              <View style={styles.options}>
                {Array.from({length: 12}, (_, index) => (
                  <Action
                    key={index}
                    title={monthFormatter.format(
                      new Date(Date.UTC(pickerYear, index, 1)),
                    )}
                    selected={
                      month ===
                      `${pickerYear}-${String(index + 1).padStart(2, '0')}`
                    }
                    onPress={() => selectMonth(index)}
                  />
                ))}
              </View>
              <Action title="All months" onPress={clearMonth} />
              <Action
                title="Cancel"
                onPress={() => setMonthPickerOpen(false)}
              />
            </ScrollView>
          </Modal>
          {!general && (
            <>
              <Field
                label="Search transactions"
                value={search}
                onChangeText={setSearch}
              />
              <Options
                label="Transaction type"
                value={typeFilter}
                choose={setTypeFilter}
                options={[{key: '', label: 'All'}, ...choices(types)]}
              />
              <Field
                label="Minimum amount"
                keyboardType="decimal-pad"
                value={min}
                onChangeText={setMin}
              />
              <Field
                label="Maximum amount"
                keyboardType="decimal-pad"
                value={max}
                onChangeText={setMax}
              />
            </>
          )}
          <Options
            label="Category"
            value={category}
            choose={setCategory}
            options={[
              {key: '', label: 'All'},
              ...categories.map(c => ({key: c.code, label: c.name})),
            ]}
          />
          <Options
            label="Payment method"
            value={method}
            choose={setMethod}
            options={[{key: '', label: 'All'}, ...choices(methods)]}
          />
          <DateField
            label="From date"
            value={startDate}
            onChange={value => {
              setMonth('');
              setStart(value);
            }}
          />
          <DateField
            label="To date"
            value={endDate}
            onChange={value => {
              setMonth('');
              setEnd(value);
            }}
          />
          <Action
            title="Apply filters"
            onPress={applyFilters}
            disabled={busy}
          />
          {user?.role === 'WORKER' && (
            <ReportExport
              dates={{
                startDate: appliedFilters.startDate,
                endDate: appliedFilters.endDate,
              }}
            />
          )}
          {!busy && !items.length && (
            <Text style={styles.detail}>
              {t('ui.No records found.', {defaultValue: 'No records found.'})}
            </Text>
          )}
          {items.map(item => (
            <Pressable
              key={item._id}
              style={styles.card}
              accessibilityRole="button"
              onPress={() =>
                general
                  ? setDetail(item)
                  : run(async () =>
                      setDetail(
                        (await api.get(`${path}/${item._id}`)).data.data,
                      ),
                    )
              }>
              <Text style={styles.label}>
                {item.workerId?.name ?? item.title ?? item.description}
              </Text>
              <Text style={styles.detail}>
                {item.currency} {(item.amountMinor / 100).toFixed(2)} ·{' '}
                {displayCode(item.transactionType ?? item.category)}
              </Text>
              <Text style={styles.detail}>
                {item.transactionId ?? item.expenseId} ·{' '}
                {new Date(
                  item.paymentDate ?? item.expenseDate,
                ).toLocaleDateString()}
              </Text>
            </Pressable>
          ))}
          {page > 1 && (
            <Action
              title="Previous page"
              onPress={() => load(page - 1)}
              disabled={busy}
            />
          )}
          {page < pages && (
            <Action
              title="Next page"
              onPress={() => load(page + 1)}
              disabled={busy}
            />
          )}
        </>
      )}
    </ScrollView>
  );
}

export function GeneralExpensesScreen(props: any) {
  return <PaymentsScreen {...props} general />;
}
