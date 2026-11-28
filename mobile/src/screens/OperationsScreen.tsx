import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Alert, ScrollView, Text, View} from 'react-native';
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
  styles,
} from '../components/Forms';
import {ReportExport} from '../components/ReportExport';
import {RootState} from '../store/store';
import {showCredentials} from './WorkersScreen';

type Panel =
  | 'reports'
  | 'foremen'
  | 'categories'
  | 'audit'
  | 'settings'
  | 'storage';

export default function OperationsScreen({route, navigation}: any) {
  const admin = useSelector(
    (state: RootState) => state.auth.user?.role === 'ADMIN',
  );
  const [panel, setPanel] = useState<Panel>('reports');
  const [rows, setRows] = useState<any>();
  const [editing, setEditing] = useState<any>();
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [code, setCode] = useState('');
  const [type, setType] = useState('WORKER');
  const [selectedCategory, setSelectedCategory] = useState<any>();
  const [startDate, setStart] = useState('');
  const [endDate, setEnd] = useState('');
  const [setting, setSetting] = useState('');
  const [value, setValue] = useState('');
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dates = {
    startDate: startDate || undefined,
    endDate: endDate || undefined,
  };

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

  const load = useCallback(
    async (
      active: Panel,
      target = 1,
      filterDates?: {startDate?: string; endDate?: string},
    ) => {
      const path =
        active === 'reports'
          ? '/reports/summary'
          : active === 'audit'
          ? '/audit-logs'
          : `/${active}`;
      const response = await api.get(path, {
        params:
          active === 'reports'
            ? filterDates
            : {
                page: target,
                limit: 25,
                includeInactive: active === 'categories' ? true : undefined,
              },
      });
      setRows(response.data.data);
      setPage(target);
      setPages(response.data.meta?.pages ?? 1);
    },
    [],
  );

  const change = useCallback(
    (key: string) => {
      const active = key as Panel;
      setPanel(active);
      setRows(undefined);
      setEditing(undefined);
      setSelectedCategory(undefined);
      setName('');
      setMobile('');
      run(() => load(active));
    },
    [load, run],
  );

  const foremanForm = useCallback((person?: any) => {
    setEditing(person ?? {});
    setName(person?.name ?? '');
    setMobile(person?.mobile ?? '');
  }, []);

  const initialized = useRef(false);
  const section = route.params?.section;
  const createForeman = route.params?.createForeman;
  useEffect(() => {
    if (!initialized.current && (!admin || !section)) {
      run(() => load('reports'));
    }
    initialized.current = true;
    if (!admin || !section) return;
    change(section);
    if (createForeman && section === 'foremen') foremanForm();
    navigation.setParams({section: undefined, createForeman: undefined});
  }, [
    admin,
    change,
    createForeman,
    foremanForm,
    load,
    navigation,
    run,
    section,
  ]);

  return (
    <ScrollView
      contentContainerStyle={styles.page}
      keyboardShouldPersistTaps="handled">
      {admin && (
        <Options
          label="Management"
          value={panel}
          choose={change}
          options={[
            {key: 'reports', label: 'Reports'},
            {key: 'foremen', label: 'Foremen'},
            {key: 'categories', label: 'Categories'},
            {key: 'audit', label: 'Audit log'},
            {key: 'settings', label: 'Settings'},
            {key: 'storage', label: 'Storage'},
          ]}
        />
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      {panel === 'reports' && (
        <>
          <DateField label="From date" value={startDate} onChange={setStart} />
          <DateField label="To date" value={endDate} onChange={setEnd} />
          <Action
            title="Run report"
            disabled={busy}
            onPress={() => run(() => load('reports', 1, dates))}
          />
          {admin && <ReportExport dates={dates} />}
          {rows &&
            (
              [
                ['Worker transactions', rows.worker],
                ['General expenses by category', rows.general],
                ['General expenses by date', rows.byDay],
                ['Daily worker expenditure', rows.daily ?? []],
                ['Weekly worker expenditure', rows.weekly ?? []],
                ['Monthly worker expenditure', rows.monthly ?? []],
                ['Payments by worker', rows.byWorker ?? []],
                ['Transactions recorded by foremen', rows.byForeman ?? []],
              ] as [string, any[]][]
            ).map(([label, collection]) => (
              <View key={label} style={styles.card}>
                <Text style={styles.label}>{label}</Text>
                {collection.length === 0 && (
                  <Text style={styles.detail}>No records.</Text>
                )}
                {collection.map(row => {
                  const matching = collection.filter(
                    entry => entry._id.currency === row._id.currency,
                  );
                  const maximum = Math.max(
                    1,
                    ...matching.map(entry => entry.amountMinor),
                  );
                  const label =
                    row.label ??
                    (row._id.category
                      ? displayCode(row._id.category)
                      : row._id.date
                      ? String(row._id.date).slice(0, 10)
                      : row._id.owner);
                  return (
                    <View
                      key={JSON.stringify(row._id)}
                      style={{gap: 5, marginVertical: 4}}>
                      <Text style={styles.detail}>
                        {label}
                        {row._id.type
                          ? ` · ${displayCode(row._id.type)}`
                          : ''}{' '}
                        · {row._id.currency}{' '}
                        {(row.amountMinor / 100).toFixed(2)}
                        {row.count === undefined
                          ? ''
                          : ` · ${row.count} records`}
                      </Text>
                      <View
                        aria-hidden
                        style={{
                          height: 5,
                          borderRadius: 4,
                          width: `${(row.amountMinor / maximum) * 100}%`,
                          backgroundColor: '#176B87',
                        }}
                      />
                    </View>
                  );
                })}
              </View>
            ))}
        </>
      )}
      {panel === 'reports' && rows?.complaintCounts && (
        <View style={styles.card}>
          <Text style={styles.label}>Complaints by status</Text>
          {rows.complaintCounts.map((row: any) => (
            <Text key={row._id} style={styles.detail}>
              {displayCode(row._id)} · {row.count}
            </Text>
          ))}
        </View>
      )}
      {panel === 'foremen' && (
        <>
          {editing ? (
            <View style={styles.card}>
              <Field label="Full name" value={name} onChangeText={setName} />
              <Field
                label="Mobile number"
                keyboardType="phone-pad"
                value={mobile}
                onChangeText={setMobile}
              />
              <Action
                title="Save foreman"
                disabled={busy || !name.trim() || !mobile.trim()}
                onPress={() =>
                  run(async () => {
                    const response = editing._id
                      ? await api.put(`/foremen/${editing._id}`, {name, mobile})
                      : await api.post('/foremen', {name, mobile});
                    if (!editing._id) showCredentials(response.data.data);
                    setEditing(undefined);
                    await load('foremen');
                  })
                }
              />
              <Action title="Cancel" onPress={() => setEditing(undefined)} />
            </View>
          ) : (
            <Action
              title="Add foreman"
              selected
              onPress={() => foremanForm()}
            />
          )}
          {rows?.map((person: any) => (
            <View key={person._id} style={styles.card}>
              <Text style={styles.label}>{person.name}</Text>
              <Text style={styles.detail}>
                {person.employeeId} · {person.active ? 'Active' : 'Inactive'}
              </Text>
              <Action
                title="Edit"
                disabled={busy}
                onPress={() => foremanForm(person)}
              />
              <Action
                title={person.active ? 'Deactivate' : 'Activate'}
                disabled={busy}
                onPress={() =>
                  confirm(
                    person.active ? 'Deactivate' : 'Activate',
                    person.name,
                    () =>
                      run(async () => {
                        await api.put(`/foremen/${person._id}`, {
                          active: !person.active,
                        });
                        await load('foremen');
                      }),
                  )
                }
              />
              <Action
                title="Reset password"
                disabled={busy}
                onPress={() =>
                  confirm('Reset password', person.name, () =>
                    run(async () => {
                      const response = await api.post(
                        `/users/${person._id}/reset-password`,
                      );
                      showCredentials({
                        ...response.data.data,
                        employeeId: person.employeeId,
                      });
                    }),
                  )
                }
              />
            </View>
          ))}
        </>
      )}
      {panel === 'categories' && (
        <>
          {!selectedCategory && (
            <Field
              label="Category code"
              value={code}
              onChangeText={setCode}
              autoCapitalize="characters"
            />
          )}
          <Field label="Category name" value={name} onChangeText={setName} />
          {!selectedCategory && (
            <Options
              label="Category type"
              value={type}
              choose={setType}
              options={[
                {key: 'WORKER', label: 'Worker'},
                {key: 'GENERAL', label: 'General'},
              ]}
            />
          )}
          <Action
            title={selectedCategory ? 'Save category' : 'Add category'}
            disabled={
              busy || (!selectedCategory && !code.trim()) || !name.trim()
            }
            onPress={() =>
              run(async () => {
                if (selectedCategory)
                  await api.put(`/categories/${selectedCategory._id}`, {
                    name: name.trim(),
                  });
                else
                  await api.post('/categories', {
                    code: code.trim().toUpperCase(),
                    name: name.trim(),
                    type,
                  });
                setCode('');
                setName('');
                setSelectedCategory(undefined);
                await load('categories');
              })
            }
          />
          {selectedCategory && (
            <Action
              title="Cancel"
              onPress={() => {
                setSelectedCategory(undefined);
                setName('');
              }}
            />
          )}
          {rows?.map((row: any) => (
            <View key={row._id} style={styles.card}>
              <Text style={styles.label}>
                {row.name} · {displayCode(row.type)}
              </Text>
              <View style={styles.options}>
                <Action
                  title="Edit"
                  disabled={busy}
                  onPress={() => {
                    setSelectedCategory(row);
                    setName(row.name);
                  }}
                />
                <Action
                  title={row.active ? 'Deactivate' : 'Activate'}
                  disabled={busy}
                  onPress={() =>
                    run(async () => {
                      await api.put(`/categories/${row._id}`, {
                        active: !row.active,
                      });
                      await load('categories');
                    })
                  }
                />
              </View>
            </View>
          ))}
        </>
      )}
      {panel === 'audit' && (
        <>
          {rows?.map((row: any) => (
            <View key={row._id} style={styles.card}>
              <Text style={styles.label}>
                {displayCode(row.action)} · {row.userName}
              </Text>
              <Text style={styles.detail}>
                {new Date(row.createdAt).toLocaleString()} · {row.reason}
              </Text>
              <Action
                title="View changes"
                onPress={() =>
                  Alert.alert(
                    displayCode(row.action),
                    JSON.stringify(
                      {
                        previous: row.previousValues,
                        updated: row.updatedValues,
                      },
                      null,
                      2,
                    ),
                  )
                }
              />
            </View>
          ))}
          {page > 1 && (
            <Action
              title="Previous page"
              disabled={busy}
              onPress={() => run(() => load('audit', page - 1))}
            />
          )}
          {page < pages && (
            <Action
              title="Next page"
              disabled={busy}
              onPress={() => run(() => load('audit', page + 1))}
            />
          )}
        </>
      )}
      {panel === 'settings' && (
        <>
          {Object.entries(rows ?? {}).map(([key, data]) => (
            <Action
              key={key}
              title={key}
              onPress={() => {
                setSetting(key);
                setValue(JSON.stringify(data));
              }}
            />
          ))}
          <Field
            label="Setting name"
            value={setting}
            onChangeText={setSetting}
          />
          <Field label="Value" value={value} onChangeText={setValue} />
          <Action
            title="Save setting"
            disabled={busy || !setting.trim()}
            onPress={() =>
              run(async () => {
                let parsed: unknown = value;
                try {
                  parsed = JSON.parse(value);
                } catch {}
                await api.put('/settings', {[setting.trim()]: parsed});
                await load('settings');
              })
            }
          />
        </>
      )}
      {panel === 'storage' && rows && (
        <View style={styles.card}>
          <Text style={styles.label}>
            Estimated database usage ·{' '}
            {(rows.databaseBytes / (1024 * 1024)).toFixed(2)} MB
          </Text>
          <Text style={styles.detail}>
            {displayCode(rows.level)} · {rows.usagePercent.toFixed(1)}% used
          </Text>
          <Text style={styles.detail}>
            GridFS media · {(rows.gridFsBytes / (1024 * 1024)).toFixed(2)} MB
          </Text>
          <Text style={styles.detail}>
            Attachments · {rows.attachmentCount}
          </Text>
          <Text style={styles.detail}>
            Configured allowance ·{' '}
            {(rows.configuredAllowanceBytes / (1024 * 1024)).toFixed(2)} MB
          </Text>
        </View>
      )}
    </ScrollView>
  );
}
