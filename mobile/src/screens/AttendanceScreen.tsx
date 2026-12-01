import React, {useEffect, useState} from 'react';
import {useIsFocused} from '@react-navigation/native';
import {useTranslation} from 'react-i18next';
import {Alert, NativeModules, ScrollView, Text, View} from 'react-native';
import {useSelector} from 'react-redux';
import {api} from '../api/client';
import {Action, DateField, errorMessage, styles} from '../components/Forms';
import {
  Attachment,
  FilePicker,
  LocalFile,
  uploadAttendance,
} from '../components/Media';
import {WorkerFilterValue, WorkerMultiSelect} from '../components/WorkerFilter';
import {RootState} from '../store/store';

type AttendanceDay = {
  workerName?: string;
  entries: {
    id: string;
    photos: string[];
    status: 'Present' | 'Absent' | 'Not marked';
    markedCount?: number;
    presentWorkers?: {id: string; name?: string; workerId?: string}[];
  }[];
};

export default function AttendanceScreen() {
  const {t} = useTranslation();
  const admin = useSelector(
    (state: RootState) => state.auth.user?.role === 'ADMIN',
  );
  const focused = useIsFocused();
  const [date, setDate] = useState(() => {
    const now = new Date();
    return new Date(now.valueOf() - now.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 10);
  });
  const [from, setFrom] = useState(date);
  const [to, setTo] = useState(date);
  const [exporting, setExporting] = useState(false);

  async function downloadAttendance() {
    setExporting(true);
    try {
      const {data} = await api.get('/media/attendance/export', {
        params: {from, to},
      });
      if (!data.data.rows.length) {
        Alert.alert(
          t('ui.No records found.', {defaultValue: 'No records found.'}),
        );
        return;
      }
      const saved = await NativeModules.MediaTools.exportPaymentsPdf(
        JSON.stringify({attendance: true, ...data.data}),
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

  const [editing, setEditing] = useState(false);
  const [removedPhotoIds, setRemovedPhotoIds] = useState<string[]>([]);
  const [day, setDay] = useState<AttendanceDay>();
  const [loadError, setLoadError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [files, setFiles] = useState<LocalFile[]>([]);
  const [workers, setWorkers] = useState<WorkerFilterValue[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!date || !focused) return;
    const controller = new AbortController();
    setDay(undefined);
    setLoadError('');
    api
      .get('/media/attendance', {
        params: {date},
        signal: controller.signal,
      })
      .then(({data}) => {
        if (!controller.signal.aborted) setDay(data.data);
      })
      .catch(e => {
        if (!controller.signal.aborted) setLoadError(errorMessage(e));
      });
    return () => controller.abort();
  }, [date, focused, refresh]);

  const entry = day?.entries[0];
  const canSave =
    !!day &&
    (editing ? !!entry : !entry && (files.length > 0 || workers.length > 0));

  function clearDraft() {
    files.forEach(file => {
      if (file.temporary)
        NativeModules.MediaTools.deleteTemporaryMedia(file.uri);
    });
    setFiles([]);
    setWorkers([]);
    setRemovedPhotoIds([]);
    setEditing(false);
    setError('');
    setSaved(false);
  }

  async function save() {
    const file = files[0];
    if (!admin || !date || !canSave || busy) return;
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      await uploadAttendance(
        file,
        date,
        workers.map(worker => worker._id),
        editing && entry ? {id: entry.id, removedPhotoIds} : undefined,
      );
      setFiles([]);
      setWorkers([]);
      setRemovedPhotoIds([]);
      setEditing(false);
      setDay(undefined);
      setSaved(true);
      setRefresh(previous => previous + 1);
    } catch (e) {
      const status = (e as {response?: {status?: number}}).response?.status;
      if (status === 409) {
        clearDraft();
        setDay(undefined);
        setRefresh(previous => previous + 1);
      }
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView
      contentContainerStyle={styles.page}
      keyboardShouldPersistTaps="handled">
      <View style={styles.card}>
        <DateField
          label={admin ? 'Filter by date' : 'Attendance date'}
          value={date}
          disabled={busy || editing}
          onChange={value => {
            if (value === date) return;
            clearDraft();
            setDate(value);
            setDay(undefined);
            setLoadError('');
          }}
        />
      </View>
      {admin && day && (!entry || editing) && (
        <View style={styles.card}>
          {editing && (
            <Text style={styles.label}>
              {t('ui.Edit attendance', {defaultValue: 'Edit attendance'})}
            </Text>
          )}
          <WorkerMultiSelect
            values={workers}
            onChange={setWorkers}
            disabled={busy}
          />
          {editing &&
            entry?.photos.map((photo, index) => {
              const removed = removedPhotoIds.includes(photo);
              return (
                <View key={photo} style={styles.field}>
                  {!removed && (
                    <Attachment id={photo} label="View attendance photo" />
                  )}
                  <Action
                    title={t(
                      removed
                        ? 'ui.Keep attendance photo'
                        : 'ui.Remove attendance photo',
                      {
                        defaultValue: removed
                          ? 'Keep photo {{number}}'
                          : 'Remove photo {{number}}',
                        number: index + 1,
                      },
                    )}
                    disabled={busy}
                    onPress={() =>
                      setRemovedPhotoIds(ids =>
                        removed
                          ? ids.filter(id => id !== photo)
                          : [...ids, photo],
                      )
                    }
                  />
                </View>
              );
            })}
          <FilePicker
            files={files}
            setFiles={setFiles}
            photoOnly
            photoLabel={editing ? 'Add photo' : 'Choose photo (optional)'}
            disabled={busy}
          />
          <Action
            title={
              busy ? 'Saving…' : editing ? 'Save changes' : 'Save attendance'
            }
            onPress={save}
            disabled={busy || !canSave}
            selected
          />
          {editing && (
            <Action title="Cancel" onPress={clearDraft} disabled={busy} />
          )}
        </View>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      {saved && (
        <Text accessibilityLiveRegion="polite" style={styles.detail}>
          {t('ui.Attendance saved.', {defaultValue: 'Attendance saved.'})}
        </Text>
      )}
      {!!loadError && (
        <Text accessibilityRole="alert" style={styles.error}>
          {loadError}
        </Text>
      )}
      {!!date && !day && !loadError && (
        <Text style={styles.detail}>{t('common.loading')}</Text>
      )}
      {!admin && day?.entries.length === 0 && (
        <Text style={styles.detail}>
          {t('ui.No attendance saved.', {
            defaultValue: 'No attendance saved for this date.',
          })}
        </Text>
      )}
      {!editing &&
        day?.entries.map(entry => (
          <View key={entry.id} style={styles.card}>
            {!admin && (
              <Text style={styles.label}>
                {day.workerName} ·{' '}
                {t(`ui.${entry.status}`, {defaultValue: entry.status})}
              </Text>
            )}
            {admin && (
              <>
                <Text style={styles.label}>
                  {entry.markedCount
                    ? t('ui.Attendance counts', {
                        defaultValue: '{{present}} present · {{absent}} absent',
                        present: entry.presentWorkers?.length ?? 0,
                        absent:
                          entry.markedCount -
                          (entry.presentWorkers?.length ?? 0),
                      })
                    : t('ui.Not marked', {defaultValue: 'Not marked'})}
                </Text>
                {entry.presentWorkers?.map(worker => (
                  <Text key={worker.id} style={styles.detail}>
                    {worker.name ??
                      t('ui.Worker unavailable', {
                        defaultValue: 'Worker unavailable',
                      })}
                    {worker.workerId ? ` · ${worker.workerId}` : ''}
                  </Text>
                ))}
              </>
            )}
            {entry.photos.map(photo => (
              <Attachment
                key={photo}
                id={photo}
                label="View attendance photo"
              />
            ))}
            {admin && (
              <Action
                title="Edit attendance"
                onPress={() => {
                  setWorkers(
                    (entry.presentWorkers ?? []).map(worker => ({
                      _id: worker.id,
                      name:
                        worker.name ??
                        t('ui.Worker unavailable', {
                          defaultValue: 'Worker unavailable',
                        }),
                    })),
                  );
                  setSaved(false);
                  setError('');
                  setEditing(true);
                }}
              />
            )}
          </View>
        ))}
      {admin && !editing && (
        <View style={styles.card}>
          <Text accessibilityRole="header" style={styles.title}>
            {t('ui.Download attendance', {defaultValue: 'Download attendance'})}
          </Text>
          <View style={{flexDirection: 'row', gap: 10}}>
            <View style={{flex: 1}}>
              <DateField
                label="From date"
                value={from}
                onChange={setFrom}
                clearable={false}
                disabled={exporting}
              />
            </View>
            <View style={{flex: 1}}>
              <DateField
                label="To date"
                value={to}
                onChange={setTo}
                clearable={false}
                disabled={exporting}
              />
            </View>
          </View>
          <Action
            title="Download attendance PDF"
            disabled={exporting || !from || !to || from > to}
            onPress={downloadAttendance}
          />
        </View>
      )}
    </ScrollView>
  );
}
