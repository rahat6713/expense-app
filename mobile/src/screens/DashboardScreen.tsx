import React, {useEffect, useState} from 'react';
import {Pressable, RefreshControl, ScrollView, Text, View} from 'react-native';
import {useIsFocused} from '@react-navigation/native';
import {useTranslation} from 'react-i18next';
import {useSelector} from 'react-redux';
import {api} from '../api/client';
import {Action, displayCode, errorMessage, styles} from '../components/Forms';
import {WorkerFilter, WorkerFilterValue} from '../components/WorkerFilter';
import {WorkerPhoto} from '../components/Media';
import {RootState} from '../store/store';

const amount = (minor: number) => (minor / 100).toFixed(2);

export default function DashboardScreen({navigation}: any) {
  const {t} = useTranslation();
  const focused = useIsFocused();
  const role = useSelector((state: RootState) => state.auth.user?.role);
  const [dashboard, setDashboard] = useState<any>();
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [workerFilter, setWorkerFilter] = useState<WorkerFilterValue | null>(
    null,
  );
  const [recent, setRecent] = useState<any[]>([]);
  const [recentError, setRecentError] = useState('');
  const [loadingRecent, setLoadingRecent] = useState(false);
  const [refreshCount, setRefreshCount] = useState(0);
  const workerFilterId = workerFilter?._id;
  useEffect(() => {
    if (!focused || !workerFilterId || role !== 'ADMIN') return;
    const controller = new AbortController();
    setRecentError('');
    setLoadingRecent(true);
    api
      .get('/transactions', {
        params: {worker: workerFilterId, limit: 5},
        signal: controller.signal,
      })
      .then(response => {
        if (!controller.signal.aborted) setRecent(response.data.data);
      })
      .catch(e => {
        if (!controller.signal.aborted) setRecentError(errorMessage(e));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingRecent(false);
      });
    return () => controller.abort();
  }, [focused, refreshCount, role, workerFilterId]);

  async function load() {
    setRefreshing(true);
    setError('');
    try {
      setDashboard((await api.get('/dashboard')).data.data);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    if (focused) load();
  }, [focused]);
  const worker = dashboard?.worker;
  const personal = role === 'WORKER';
  const admin = role === 'ADMIN';
  const totals = new Map<string, Record<string, number>>();
  function add(currency: string, type: string, value: number) {
    const row = totals.get(currency) ?? {};
    row[type] = value;
    totals.set(currency, row);
  }
  dashboard?.transactions.forEach((row: any) =>
    add(row._id.currency, row._id.type, row.amountMinor),
  );
  dashboard?.general.forEach((row: any) =>
    add(row._id, 'GENERAL', row.amountMinor),
  );
  if (dashboard && !totals.size) totals.set(dashboard.defaultCurrency, {});
  const open = dashboard?.complaints.reduce(
    (sum: number, row: any) =>
      sum + (!['REJECTED', 'RESOLVED'].includes(row._id) ? row.count : 0),
    0,
  );
  const resolved =
    dashboard?.complaints.find((row: any) => row._id === 'RESOLVED')?.count ??
    0;

  function recentList(items: any[]) {
    return items.map(item => (
      <Pressable
        key={item._id}
        style={styles.card}
        accessibilityRole="button"
        onPress={() => navigation.navigate('Payments', {id: item._id})}>
        <Text style={styles.label}>
          {personal
            ? item.description || displayCode(item.transactionType)
            : item.workerId?.name ?? item.description}
        </Text>
        <Text style={styles.detail}>
          {item.currency} {amount(item.amountMinor)} ·{' '}
          {displayCode(item.transactionType)}
        </Text>
        <Text style={styles.detail}>
          {item.transactionId} ·{' '}
          {new Date(item.paymentDate).toLocaleDateString()}
        </Text>
      </Pressable>
    ));
  }

  const adminRecent = workerFilter ? recent : dashboard?.recent ?? [];

  return (
    <ScrollView
      contentContainerStyle={styles.page}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            load();
            setRefreshCount(previous => previous + 1);
          }}
        />
      }>
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      {admin && (
        <>
          <View style={styles.card}>
            <Text style={styles.label}>{t('dashboard.recent')}</Text>
            <WorkerFilter
              value={workerFilter}
              onChange={value => {
                if (value?._id === workerFilter?._id) return;
                setRecent([]);
                setRecentError('');
                setLoadingRecent(!!value);
                setWorkerFilter(value);
              }}
            />
            <Action
              title="View all transactions"
              onPress={() => navigation.navigate('Payments', {workerFilter})}
            />
            {workerFilter && recentError ? (
              <Text accessibilityRole="alert" style={styles.error}>
                {recentError}
              </Text>
            ) : (workerFilter ? loadingRecent : !dashboard && !error) ? (
              <Text style={styles.detail}>{t('common.loading')}</Text>
            ) : (
              !adminRecent.length && (
                <Text style={styles.detail}>
                  {t('ui.No records found.', {
                    defaultValue: 'No records found.',
                  })}
                </Text>
              )
            )}
          </View>
          {!(workerFilter && loadingRecent) && recentList(adminRecent)}
        </>
      )}
      {worker && (
        <View style={styles.card}>
          <WorkerPhoto
            name={worker.name}
            id={worker.profilePhotoAttachmentId}
          />
          <Text style={styles.title}>{worker.name}</Text>
          <Text style={styles.detail}>
            {worker.workerId} · {worker.designation}
          </Text>
          <Text style={styles.detail}>{worker.assignedForeman?.name}</Text>
        </View>
      )}
      {dashboard && !personal && (
        <View style={styles.card}>
          <Text style={styles.label}>
            {t('common.workers')} · {dashboard.workers}
          </Text>
          <Text style={styles.detail}>
            {t('dashboard.active')} · {dashboard.activeWorkers}
          </Text>
          {admin && (
            <>
              <Text style={styles.detail}>
                {t('dashboard.inactive')} ·{' '}
                {dashboard.workers - dashboard.activeWorkers}
              </Text>
              <Text style={styles.detail}>
                {t('dashboard.foremen')} · {dashboard.foremen}
              </Text>
            </>
          )}
        </View>
      )}
      {Array.from(totals, ([currency, row]) => (
        <View style={styles.card} key={currency}>
          <Text style={styles.label}>
            {t(personal ? 'dashboard.received' : 'dashboard.direct')} ·{' '}
            {currency} {amount(row.DIRECT_PAYMENT ?? 0)}
          </Text>
          {!personal && (
            <>
              <Text style={styles.detail}>
                {t('dashboard.workerExpenses')} · {currency}{' '}
                {amount(row.WORKER_EXPENSE ?? 0)}
              </Text>
              <Text style={styles.detail}>
                {t('common.expenses')} · {currency} {amount(row.GENERAL ?? 0)}
              </Text>
            </>
          )}
          <Text style={styles.detail}>
            {t('dashboard.reimbursements')} · {currency}{' '}
            {amount(row.REIMBURSEMENT ?? 0)}
          </Text>
          <Text style={styles.detail}>
            {t('dashboard.deductions')} · {currency}{' '}
            {amount(row.DEDUCTION ?? 0)}
          </Text>
          {role === 'FOREMAN' && (
            <Text style={styles.detail}>
              {t('dashboard.recordedByMe')} · {currency}{' '}
              {amount(
                dashboard?.recordedByMe?.find(
                  (entry: any) => entry._id === currency,
                )?.amountMinor ?? 0,
              )}
            </Text>
          )}
          {admin && (
            <>
              <Text style={styles.detail}>
                {t('dashboard.today')} · {currency}{' '}
                {amount(dashboard?.periods?.[currency]?.today ?? 0)}
              </Text>
              <Text style={styles.detail}>
                {t('dashboard.month')} · {currency}{' '}
                {amount(dashboard?.periods?.[currency]?.month ?? 0)}
              </Text>
            </>
          )}
          {admin && (
            <Text style={styles.label}>
              {t('dashboard.expenditure')} · {currency}{' '}
              {amount(
                (row.DIRECT_PAYMENT ?? 0) +
                  (row.WORKER_EXPENSE ?? 0) +
                  (row.REIMBURSEMENT ?? 0) +
                  (row.GENERAL ?? 0),
              )}
            </Text>
          )}
        </View>
      ))}
      {dashboard && (
        <View style={styles.card}>
          <Text style={styles.label}>{t('common.complaints')}</Text>
          <Text style={styles.detail}>
            {t('dashboard.open')} · {open} {t('dashboard.resolved')} ·{' '}
            {resolved}
          </Text>
        </View>
      )}
      {admin && dashboard?.storage && (
        <View style={styles.card}>
          <Text style={styles.label}>
            {t('dashboard.storage')} ·{' '}
            {dashboard.storage.usagePercent.toFixed(1)}%
          </Text>
          <Text style={styles.detail}>
            {displayCode(dashboard.storage.level)}
          </Text>
        </View>
      )}
      {personal ? (
        <Action
          title={t('common.raiseIssue')}
          selected
          onPress={() => navigation.navigate('Complaints', {create: true})}
        />
      ) : (
        <View style={styles.options}>
          <Action
            title={t('common.addWorker')}
            onPress={() => navigation.navigate('Workers', {create: true})}
          />
          <Action
            title={t('common.addPayment')}
            onPress={() => navigation.navigate('Payments', {create: true})}
          />
          <Action
            title={t('common.expenses')}
            onPress={() => navigation.navigate('Expenses')}
          />
          {admin && (
            <>
              <Action
                title={t('dashboard.addForeman')}
                onPress={() =>
                  navigation.navigate('Operations', {
                    section: 'foremen',
                    createForeman: true,
                  })
                }
              />
              <Action
                title={t('dashboard.addExpense')}
                onPress={() => navigation.navigate('Expenses', {create: true})}
              />
              <Action
                title={t('dashboard.storage')}
                onPress={() =>
                  navigation.navigate('Operations', {section: 'storage'})
                }
              />
            </>
          )}
          <Action
            title={t('dashboard.reports')}
            onPress={() => navigation.navigate('Operations')}
          />
        </View>
      )}
      {dashboard?.recentActivity?.length > 0 && (
        <View style={styles.card}>
          <Text style={styles.label}>{t('dashboard.workerActivity')}</Text>
          {dashboard.recentActivity.map((event: any) => (
            <Text key={event._id} style={styles.detail}>
              {event.updatedValues?.name} · {displayCode(event.action)} ·{' '}
              {new Date(event.createdAt).toLocaleDateString()}
            </Text>
          ))}
        </View>
      )}
      {!admin && dashboard?.recent.length > 0 && (
        <Text style={styles.label}>{t('dashboard.recent')}</Text>
      )}
      {!admin && recentList(dashboard?.recent ?? [])}
    </ScrollView>
  );
}
