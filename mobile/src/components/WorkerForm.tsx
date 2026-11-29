import React, {useCallback, useState} from 'react';
import {useFocusEffect} from '@react-navigation/native';
import {useTranslation} from 'react-i18next';
import {Text, View} from 'react-native';
import {useSelector} from 'react-redux';
import {api} from '../api/client';
import {RootState} from '../store/store';
import {
  Action,
  DateField,
  Dropdown,
  Field,
  Options,
  errorMessage,
  styles,
} from './Forms';
import {FilePicker, LocalFile, uploadMedia} from './Media';

const accountRoles = [
  {key: 'ADMIN', label: 'Admin'},
  {key: 'FOREMAN', label: 'Foreman'},
  {key: 'WORKER', label: 'Worker'},
  {key: 'CLIENT', label: 'Client'},
];
export function WorkerForm({
  worker,
  allowAccountRoles = false,
  onSaved,
  onCancel,
}: {
  worker?: any;
  allowAccountRoles?: boolean;
  onSaved: (worker: any, credentials?: any) => void;
  onCancel: () => void;
}) {
  const admin = useSelector(
    (state: RootState) => state.auth.user?.role === 'ADMIN',
  );
  const {t, i18n} = useTranslation();
  const originalForeman =
    worker?.assignedForeman?._id ?? worker?.assignedForeman ?? '';
  const [accountRole, setAccountRole] = useState('WORKER');
  const isWorker = accountRole === 'WORKER';
  const [name, setName] = useState(worker?.name ?? '');
  const [mobile, setMobile] = useState(worker?.mobile ?? '');
  const [foreman, setForeman] = useState(originalForeman);
  const [address, setAddress] = useState(worker?.address ?? '');
  const [joiningDate, setJoiningDate] = useState(
    worker?.joiningDate?.slice(0, 10) ?? new Date().toISOString().slice(0, 10),
  );
  const [notes, setNotes] = useState(worker?.notes ?? '');
  const [status, setStatus] = useState(worker?.accountStatus ?? 'ACTIVE');
  const [language, setLanguage] = useState(worker?.preferredLanguage ?? 'en');
  const [foremen, setForemen] = useState<any[]>([]);
  const [photo, setPhoto] = useState<LocalFile[]>([]);
  const [saved, setSaved] = useState<any>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [foremenStatus, setForemenStatus] = useState<
    'loading' | 'ready' | 'failed'
  >('loading');
  useFocusEffect(
    useCallback(() => {
      if (!admin) return;
      let active = true;
      setForemenStatus('loading');
      api
        .get('/foremen')
        .then(response => {
          if (!active) return;
          setForemen(response.data.data);
          setForemenStatus('ready');
        })
        .catch(() => {
          if (active) setForemenStatus('failed');
        });
      return () => {
        active = false;
      };
    }, [admin]),
  );

  const assignmentChanged = admin && foreman !== originalForeman;

  async function save() {
    setBusy(true);
    setError('');
    try {
      if (!isWorker) {
        const {data} = await api.post('/users', {
          name,
          mobile,
          role: accountRole,
          preferredLanguage: language,
        });
        onSaved(undefined, data.data);
        return;
      }
      let record = saved;
      if (!record) {
        const body = {
          name,
          mobile,
          ...(worker ? {} : {designation: 'Worker'}),
          address,
          notes,
          joiningDate: joiningDate || undefined,
          accountStatus: status,
          preferredLanguage: language,
          ...(assignmentChanged ? {assignedForeman: foreman || null} : {}),
        };
        const response = worker
          ? await api.put(`/workers/${worker._id}`, body)
          : await api.post('/workers', body);
        record = worker ? {worker: response.data.data} : response.data.data;
        setSaved(record);
      }
      const attachment =
        photo[0] &&
        (await uploadMedia(photo[0], 'WORKER_PROFILE', record.worker._id));
      onSaved(
        attachment
          ? {...record.worker, profilePhotoAttachmentId: attachment}
          : record.worker,
        record.temporaryPassword ? record : undefined,
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.card}>
      <Text style={styles.title}>
        {worker
          ? t('ui.Edit worker', {defaultValue: 'Edit worker'})
          : allowAccountRoles && admin
          ? t('ui.Add account', {defaultValue: 'Add account'})
          : t('ui.Add worker', {defaultValue: 'Add worker'})}
      </Text>
      {!saved && (
        <>
          {!worker && (
            <Dropdown
              label="Designation"
              placeholder="Select designation"
              value={accountRole}
              choose={setAccountRole}
              options={
                admin && allowAccountRoles
                  ? accountRoles
                  : accountRoles.slice(-1)
              }
              disabled={!admin || !allowAccountRoles || busy}
            />
          )}
          <Field label="Full name" value={name} onChangeText={setName} />
          <Field
            label="Mobile number"
            value={mobile}
            onChangeText={setMobile}
            keyboardType="phone-pad"
          />
          {isWorker && (
            <>
              <Field
                label="Address (optional)"
                value={address}
                onChangeText={setAddress}
              />
              <Field
                label="Notes (optional)"
                value={notes}
                onChangeText={setNotes}
              />
              <DateField
                label="Joining date"
                value={joiningDate}
                onChange={setJoiningDate}
              />
            </>
          )}
          <Options
            label="Preferred language"
            value={language}
            choose={value => {
              setLanguage(value);
              void i18n.changeLanguage(value);
            }}
            options={[
              {key: 'en', label: 'English'},
              {key: 'hi', label: 'हिन्दी'},
              {key: 'zh', label: '简体中文'},
            ]}
          />
          {worker && (
            <Options
              label="Account status"
              value={status}
              choose={setStatus}
              options={[
                {key: 'ACTIVE', label: 'Active'},
                {key: 'INACTIVE', label: 'Inactive'},
              ]}
            />
          )}
          {admin && isWorker && (
            <>
              <Options
                label="Assigned foreman (optional)"
                value={foreman}
                choose={setForeman}
                options={[
                  {key: '', label: 'Unassigned'},
                  ...foremen
                    .filter(person => person.active || person._id === foreman)
                    .map(person => ({key: person._id, label: person.name})),
                ]}
              />
              {foremenStatus === 'failed' && (
                <Text accessibilityLiveRegion="polite" style={styles.detail}>
                  {t('ui.Foremen unavailable', {
                    defaultValue:
                      'Could not load foremen. You can save an unassigned worker.',
                  })}
                </Text>
              )}
            </>
          )}
        </>
      )}
      {isWorker && (
        <FilePicker
          files={photo}
          setFiles={setPhoto}
          photoOnly
          disabled={busy}
        />
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      {!saved && (!name.trim() || !mobile.trim()) && (
        <Text style={styles.detail}>
          {t('ui.Staff required fields', {
            defaultValue: 'Full name and mobile number are required.',
          })}
        </Text>
      )}
      <Action
        title={
          busy
            ? 'Saving…'
            : saved
            ? 'Finish saving'
            : isWorker
            ? 'Save worker'
            : 'Save account'
        }
        disabled={busy || (!saved && (!name.trim() || !mobile.trim()))}
        onPress={save}
        selected
      />
      <Action
        title={saved ? 'Continue without photo' : 'Cancel'}
        disabled={busy}
        onPress={() =>
          saved
            ? onSaved(saved.worker, saved.temporaryPassword ? saved : undefined)
            : onCancel()
        }
      />
    </View>
  );
}
