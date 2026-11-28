import {useTranslation} from 'react-i18next';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Pressable, RefreshControl, ScrollView, Text, View} from 'react-native';
import {useSelector} from 'react-redux';
import {api} from '../api/client';
import {
  Action,
  Field,
  Options,
  displayCode,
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

const categories = [
  'INCORRECT_PAYMENT_AMOUNT',
  'MISSING_PAYMENT',
  'SALARY_ISSUE',
  'ADVANCE_PAYMENT_ISSUE',
  'INCORRECT_EXPENSE_ENTRY',
  'INCORRECT_DEDUCTION',
  'MISSING_PAYMENT_PROOF',
  'WORK_RELATED_ISSUE',
  'GENERAL_COMPLAINT',
  'OTHER',
];
const statuses = [
  'OPEN',
  'UNDER_REVIEW',
  'AWAITING_WORKER_RESPONSE',
  'RESOLVED',
  'REJECTED',
  'REOPENED',
];
const options = (values: string[]) =>
  values.map(key => ({key, label: displayCode(key)}));

export default function ComplaintsScreen({route, navigation}: any) {
  const {t} = useTranslation();
  const role = useSelector((state: RootState) => state.auth.user?.role);
  const [items, setItems] = useState<any[]>([]);
  const [detail, setDetail] = useState<any>();
  const [creating, setCreating] = useState(false);
  const [transaction, setTransaction] = useState<string>();
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('GENERAL_COMPLAINT');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [message, setMessage] = useState('');
  const [status, setStatus] = useState('');
  const [files, setFiles] = useState<LocalFile[]>([]);
  const [saved, setSaved] = useState<string>();
  const uploader = useRef<AbortController>();
  const [progress, setProgress] = useState(0);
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
      setError(
        uploader.current?.signal.aborted
          ? 'Upload canceled. Your message is saved.'
          : errorMessage(e),
      );
    } finally {
      uploader.current = undefined;
      setBusy(false);
    }
  }, []);

  const list = useCallback(async (target: number) => {
    const response = await api.get('/complaints', {params: {page: target}});
    setItems(response.data.data);
    setPage(target);
    setPages(response.data.meta?.pages ?? 1);
  }, []);

  async function open(id: string) {
    const response = await api.get(`/complaints/${id}`);
    setDetail(response.data.data);
    setStatus(response.data.data.complaint.status);
  }

  useEffect(() => {
    run(() => list(1));
  }, [list, run]);
  useEffect(() => {
    if (route.params?.id) {
      run(() => open(route.params.id));
    } else if (
      (route.params?.transaction || route.params?.create) &&
      role === 'WORKER'
    ) {
      setTransaction(route.params.transaction);
      setCreating(true);
      setDetail(undefined);
      setFiles([]);
      setSaved(undefined);
    }
    if (route.params?.id || route.params?.transaction || route.params?.create)
      navigation.setParams({
        id: undefined,
        transaction: undefined,
        create: undefined,
      });
  }, [
    route.params?.id,
    route.params?.transaction,
    route.params?.create,
    role,
    navigation,
    run,
  ]);

  async function submit() {
    let id = saved;
    const complaintId = detail?.complaint._id;
    if (!id) {
      const response = creating
        ? await api.post('/complaints', {
            title,
            description,
            category,
            relatedTransactionId: transaction,
            disputedAmountMinor: amount ? minorUnits(amount) : undefined,
          })
        : await api.post(`/complaints/${complaintId}/messages`, {message});
      id = response.data.data._id as string;
      setSaved(id);
    }
    uploader.current = new AbortController();
    for (const file of files) {
      setProgress(0);
      await uploadMedia(
        file,
        creating ? 'COMPLAINT' : 'COMPLAINT_MESSAGE',
        id,
        setProgress,
        uploader.current.signal,
      );
      setFiles(previous => previous.filter(item => item !== file));
    }
    finish();
    await open(creating ? id : complaintId);
  }

  function finish() {
    setCreating(false);
    setTitle('');
    setDescription('');
    setAmount('');
    setTransaction(undefined);
    setMessage('');
    setFiles([]);
    setSaved(undefined);
  }

  const complaint = detail?.complaint;
  const closed = ['RESOLVED', 'REJECTED'].includes(complaint?.status);
  const composer = (
    <>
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
      <Action
        title={
          saved
            ? 'Retry attachments'
            : creating
            ? 'Submit complaint'
            : 'Send response'
        }
        selected
        disabled={
          busy ||
          (!saved &&
            (creating ? !title.trim() || !description.trim() : !message.trim()))
        }
        onPress={() => run(submit)}
      />
      {saved && (
        <Action
          title="Finish"
          disabled={busy}
          onPress={() =>
            run(async () => {
              const id = creating ? saved : complaint._id;
              finish();
              await open(id);
            })
          }
        />
      )}
    </>
  );

  return (
    <ScrollView
      contentContainerStyle={styles.page}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        !creating && !detail ? (
          <RefreshControl
            refreshing={busy}
            onRefresh={() => run(() => list(page))}
          />
        ) : undefined
      }>
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      {creating ? (
        <View style={styles.card}>
          <Text style={styles.title}>
            {t('ui.Raise an issue', {defaultValue: 'Raise an issue'})}
          </Text>
          {transaction && (
            <Text style={styles.detail}>
              {t('ui.Linked to the selected transaction', {
                defaultValue: 'Linked to the selected transaction',
              })}
            </Text>
          )}
          {!saved && (
            <>
              <Field
                label="Complaint title"
                value={title}
                onChangeText={setTitle}
              />
              <Options
                label="Category"
                options={options(categories)}
                value={category}
                choose={setCategory}
              />
              <Field
                label="Description"
                multiline
                value={description}
                onChangeText={setDescription}
              />
              <Field
                label="Disputed amount"
                keyboardType="decimal-pad"
                value={amount}
                onChangeText={setAmount}
              />
            </>
          )}
          {composer}
          {!saved && <Action title="Cancel" disabled={busy} onPress={finish} />}
        </View>
      ) : complaint ? (
        <>
          <Action
            title="Back to complaints"
            disabled={busy}
            onPress={() => {
              finish();
              setDetail(undefined);
              run(() => list(page));
            }}
          />
          <View style={styles.card}>
            <Text style={styles.title}>{complaint.title}</Text>
            <Text style={styles.label}>
              {complaint.complaintId} · {displayCode(complaint.status)}
            </Text>
            <Text style={styles.detail}>{complaint.description}</Text>
            <Text style={styles.detail}>
              {new Date(complaint.createdAt).toLocaleString()}
            </Text>
            {complaint.attachments?.map((id: string) => (
              <Attachment key={id} id={id} />
            ))}
            {complaint.relatedTransactionId && (
              <Action
                title="View related transaction"
                onPress={() =>
                  navigation.navigate('Payments', {
                    id: complaint.relatedTransactionId,
                  })
                }
              />
            )}
          </View>
          {detail.messages.map((entry: any) => (
            <View key={entry._id} style={styles.card}>
              <Text style={styles.label}>
                {entry.senderName} · {displayCode(entry.senderRole)}
              </Text>
              <Text style={styles.detail}>{entry.message}</Text>
              <Text style={styles.detail}>
                {new Date(entry.createdAt).toLocaleString()}
              </Text>
              {entry.attachments?.map((id: string) => (
                <Attachment key={id} id={id} />
              ))}
            </View>
          ))}
          {!closed && (
            <View style={styles.card}>
              {!saved && (
                <Field
                  label="Response"
                  multiline
                  value={message}
                  onChangeText={setMessage}
                />
              )}
              {composer}
            </View>
          )}
          {role === 'WORKER' && closed && (
            <Action
              title="Reopen complaint"
              disabled={busy}
              onPress={() =>
                run(async () => {
                  await api.post(`/complaints/${complaint._id}/reopen`);
                  await open(complaint._id);
                })
              }
            />
          )}
          {role !== 'WORKER' && (
            <View style={styles.card}>
              <Options
                label="Status"
                options={options(
                  role === 'ADMIN'
                    ? statuses
                    : statuses.filter(value =>
                        [
                          'UNDER_REVIEW',
                          'AWAITING_WORKER_RESPONSE',
                          'REOPENED',
                        ].includes(value),
                      ),
                )}
                value={status}
                choose={setStatus}
              />
              <Action
                title="Update status"
                disabled={busy || status === complaint.status}
                onPress={() =>
                  run(async () => {
                    await api.put(`/complaints/${complaint._id}/status`, {
                      status,
                    });
                    await open(complaint._id);
                  })
                }
              />
            </View>
          )}
        </>
      ) : (
        <>
          {role === 'WORKER' && (
            <Action
              title="Raise an issue"
              selected
              onPress={() => setCreating(true)}
            />
          )}
          {!busy && !items.length && (
            <Text style={styles.detail}>
              {t('ui.No complaints found.', {
                defaultValue: 'No complaints found.',
              })}
            </Text>
          )}
          {items.map(item => (
            <Pressable
              key={item._id}
              accessibilityRole="button"
              style={styles.card}
              onPress={() => run(() => open(item._id))}>
              <Text style={styles.label}>{item.title}</Text>
              <Text style={styles.detail}>
                {item.complaintId} · {displayCode(item.status)}
              </Text>
            </Pressable>
          ))}
          {page > 1 && (
            <Action
              title="Previous page"
              disabled={busy}
              onPress={() => run(() => list(page - 1))}
            />
          )}
          {page < pages && (
            <Action
              title="Next page"
              disabled={busy}
              onPress={() => run(() => list(page + 1))}
            />
          )}
        </>
      )}
    </ScrollView>
  );
}
