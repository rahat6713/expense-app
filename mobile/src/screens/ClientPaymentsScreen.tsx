import React, {useCallback, useRef, useState} from 'react';
import {useFocusEffect} from '@react-navigation/native';
import {useTranslation} from 'react-i18next';
import {
  Alert,
  Modal,
  NativeModules,
  ScrollView,
  Text,
  View,
} from 'react-native';
import {useSelector} from 'react-redux';
import {api} from '../api/client';
import {
  Action,
  DateField,
  Dropdown,
  Field,
  errorMessage,
  minorUnits,
  styles,
} from '../components/Forms';
import {
  Attachment,
  FilePicker,
  LocalFile,
  uploadMedia,
} from '../components/Media';
import {RootState} from '../store/store';

type Account = {_id: string; name: string; employeeId: string};
type Payment = {
  _id: string;
  adminId?: Account;
  createdBy?: Account;
  amountMinor: number;
  currency: string;
  paymentDate: string;
  attachments: string[];
};

export default function ClientPaymentsScreen({
  header,
}: {
  header?: React.ReactNode;
}) {
  const {t} = useTranslation();
  const client = useSelector(
    (state: RootState) => state.auth.user?.role === 'CLIENT',
  );
  const [clientFilter, setClientFilter] = useState('');
  const [clients, setClients] = useState<Account[]>([]);
  const [month, setMonth] = useState<{year: number; index: number}>();
  const [year, setYear] = useState(new Date().getFullYear());
  const [monthOpen, setMonthOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [admins, setAdmins] = useState<Account[]>([]);
  const [currency, setCurrency] = useState('');
  const [adminId, setAdminId] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString());
  const [photos, setPhotos] = useState<LocalFile[]>([]);
  const [items, setItems] = useState<Payment[]>();
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [requestId, setRequestId] = useState('');
  const committed = useRef<string>();

  const historyFilters = useCallback(
    () => ({
      client: clientFilter || undefined,
      startDate: month && new Date(month.year, month.index, 1).toISOString(),
      endDate:
        month &&
        new Date(
          new Date(month.year, month.index + 1, 1).getTime() - 1,
        ).toISOString(),
    }),
    [clientFilter, month],
  );

  async function download() {
    setExporting(true);
    try {
      const filters = historyFilters();
      const rows: string[][] = [];
      for (let target = 1; ; target += 1) {
        const {data} = await api.get('/client-payments', {
          params: {...filters, page: target},
        });
        for (const item of data.data as Payment[]) {
          rows.push([
            item.adminId?.name ?? '—',
            item.adminId?.employeeId ?? '—',
            `${item.currency} ${(item.amountMinor / 100).toFixed(2)}`,
            new Date(item.paymentDate).toLocaleString(),
          ]);
        }
        if (target >= data.meta.pages) break;
      }
      if (!rows.length) {
        Alert.alert(
          t('ui.No records found.', {defaultValue: 'No records found.'}),
        );
        return;
      }
      const saved = await NativeModules.MediaTools.exportPaymentsPdf(
        JSON.stringify({rows}),
      );
      if (saved)
        Alert.alert(t('ui.Export saved', {defaultValue: 'Export saved'}));
    } catch (e) {
      Alert.alert(
        t('ui.Export failed', {defaultValue: 'Export failed'}),
        errorMessage(e),
      );
    } finally {
      setExporting(false);
    }
  }

  const load = useCallback(
    async (target = 1) => {
      setLoading(true);
      try {
        const {data} = await api.get('/client-payments', {
          params: {...historyFilters(), page: target},
        });
        setItems(data.data);
        setPage(target);
        setPages(data.meta.pages);
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        setLoading(false);
      }
    },
    [historyFilters],
  );

  useFocusEffect(
    useCallback(() => {
      void load();
      const controller = new AbortController();
      if (!client) {
        api
          .get('/client-payments/clients', {signal: controller.signal})
          .then(({data}) => setClients(data.data))
          .catch(e => {
            if (!controller.signal.aborted) setError(errorMessage(e));
          });
        return () => controller.abort();
      }
      api
        .get('/client-payments/admins', {signal: controller.signal})
        .then(({data}) => {
          setAdmins(data.data.admins);
          setCurrency(data.data.currency);
        })
        .catch(e => {
          if (!controller.signal.aborted) setError(errorMessage(e));
        });
      return () => controller.abort();
    }, [client, load]),
  );

  async function save() {
    if (busy || !adminId || !date) return;
    setError('');
    setBusy(true);
    try {
      const amountMinor = minorUnits(amount);
      if (amountMinor <= 0)
        throw new Error('Enter an amount greater than zero.');
      const key =
        requestId || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      setRequestId(key);
      if (!committed.current) {
        const {data} = await api.post('/client-payments', {
          adminId,
          amountMinor,
          paymentDate: date,
          requestId: key,
        });
        committed.current = data.data._id;
      }
      for (const photo of photos) {
        await uploadMedia(photo, 'CLIENT_PAYMENT', committed.current!);
        setPhotos(previous => previous.filter(item => item !== photo));
      }
      committed.current = undefined;
      setRequestId('');
      setAdminId('');
      setAmount('');
      setDate(new Date().toISOString());
      await load();
    } catch (e) {
      if (committed.current) await load();
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView
      contentContainerStyle={styles.page}
      keyboardShouldPersistTaps="handled">
      {header}
      {!client && (
        <Dropdown
          label="Client"
          placeholder="All clients"
          value={clientFilter}
          options={[
            {key: '', label: 'All clients'},
            ...clients.map(account => ({
              key: account._id,
              label: `${account.name} · ${account.employeeId}`,
            })),
          ]}
          disabled={loading}
          choose={value => {
            if (value !== clientFilter) setItems(undefined);
            setClientFilter(value);
          }}
        />
      )}
      {client && (
        <View style={styles.card}>
          <Dropdown
            label="Recipient admin"
            placeholder="Select admin"
            options={admins.map(admin => ({
              key: admin._id,
              label: `${admin.name} · ${admin.employeeId}`,
            }))}
            value={adminId}
            choose={setAdminId}
            disabled={busy || !!requestId}
          />
          <Field
            label="Amount"
            placeholder={currency}
            keyboardType="decimal-pad"
            value={amount}
            onChangeText={setAmount}
            editable={!busy && !requestId}
          />
          <DateField
            label="Date and time"
            value={date}
            onChange={setDate}
            includeTime
            disabled={busy || !!requestId}
          />
          <FilePicker
            files={photos}
            setFiles={setPhotos}
            photoOnly
            appendPhotos
            photoLabel="Choose photo (optional)"
            disabled={busy}
          />
          <Action
            title={
              busy ? 'Saving…' : requestId ? 'Retry save' : 'Save money given'
            }
            selected
            disabled={busy || !adminId || !amount.trim() || !date}
            onPress={save}
          />
        </View>
      )}
      {client && (
        <View style={styles.card}>
          <Text style={styles.label}>
            {t('ui.Month', {defaultValue: 'Month'})}
          </Text>
          <Action
            title={
              month
                ? new Date(month.year, month.index, 1).toLocaleDateString(
                    undefined,
                    {month: 'long', year: 'numeric'},
                  )
                : 'All months'
            }
            disabled={loading || busy || exporting}
            onPress={() => {
              setYear(month?.year ?? new Date().getFullYear());
              setMonthOpen(true);
            }}
          />
          <Action
            title="Download payments PDF"
            disabled={loading || exporting || !items?.length}
            onPress={download}
          />
        </View>
      )}
      <Modal
        visible={monthOpen}
        animationType="slide"
        onRequestClose={() => setMonthOpen(false)}>
        <ScrollView contentContainerStyle={styles.page}>
          <Text style={styles.title}>
            {t('ui.Select month', {defaultValue: 'Select month'})}
          </Text>
          <View style={styles.options}>
            <Action
              title="Previous year"
              onPress={() => setYear(value => value - 1)}
            />
            <Action
              title="Next year"
              onPress={() => setYear(value => value + 1)}
            />
          </View>
          <Text style={styles.label}>{year}</Text>
          <View style={styles.options}>
            {Array.from({length: 12}, (_, index) => (
              <Action
                key={index}
                title={new Date(year, index, 1).toLocaleDateString(undefined, {
                  month: 'long',
                })}
                selected={month?.year === year && month.index === index}
                onPress={() => {
                  setItems(undefined);
                  setPage(1);
                  setPages(1);
                  setMonth({year, index});
                  setMonthOpen(false);
                }}
              />
            ))}
          </View>
          <Action
            title="All months"
            onPress={() => {
              if (month) {
                setItems(undefined);
                setPage(1);
                setPages(1);
                setMonth(undefined);
              }
              setMonthOpen(false);
            }}
          />
          <Action title="Cancel" onPress={() => setMonthOpen(false)} />
        </ScrollView>
      </Modal>
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      {loading && <Text style={styles.detail}>{t('common.loading')}</Text>}
      {!loading && items?.length === 0 && (
        <Text style={styles.detail}>
          {t('ui.No records found.', {defaultValue: 'No records found.'})}
        </Text>
      )}
      {items?.map(item => {
        const account = client ? item.adminId : item.createdBy;
        return (
          <View key={item._id} style={styles.card}>
            <Text style={styles.label}>
              {account?.name} · {account?.employeeId}
            </Text>
            <Text style={styles.detail}>
              {item.currency} {(item.amountMinor / 100).toFixed(2)}
            </Text>
            <Text style={styles.detail}>
              {new Date(item.paymentDate).toLocaleString()}
            </Text>
            {item.attachments.map(id => (
              <Attachment key={id} id={id} />
            ))}
          </View>
        );
      })}
      {page > 1 && (
        <Action
          title="Previous page"
          disabled={loading}
          onPress={() => load(page - 1)}
        />
      )}
      {page < pages && (
        <Action
          title="Next page"
          disabled={loading}
          onPress={() => load(page + 1)}
        />
      )}
    </ScrollView>
  );
}
