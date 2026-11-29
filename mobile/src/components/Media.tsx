import React, {useState} from 'react';
import {Alert, Image, Modal, NativeModules, Text, View} from 'react-native';
import {api, getSavedSession} from '../api/client';
import {API_BASE_URL} from '../config/api';
import {useSelector} from 'react-redux';
import {RootState} from '../store/store';
import {Action, errorMessage, styles} from './Forms';

export type LocalFile = {
  uri: string;
  name: string;
  type: string;
  size: number;
  temporary?: boolean;
};

export function uploadMedia(
  file: LocalFile,
  entityType: string,
  entityId: string,
  progress?: (value: number) => void,
  signal?: AbortSignal,
) {
  return uploadAttachment(
    '/media/upload',
    file,
    {entityType, entityId},
    progress,
    signal,
  );
}

export function uploadAttendance(
  file: LocalFile | undefined,
  date: string,
  presentWorkerIds: string[],
  edit?: {id: string; removedPhotoIds: string[]},
) {
  return uploadAttachment(
    edit ? `/media/attendance/${edit.id}` : '/media/attendance',
    file,
    {
      date,
      presentWorkerIds: JSON.stringify(presentWorkerIds),
      ...(edit && {removedPhotoIds: JSON.stringify(edit.removedPhotoIds)}),
    },
    undefined,
    undefined,
    edit ? 'PUT' : 'POST',
  );
}

async function uploadAttachment(
  path: string,
  file: LocalFile | undefined,
  fields: Record<string, string>,
  progress?: (value: number) => void,
  signal?: AbortSignal,
  method: 'POST' | 'PUT' = 'POST',
) {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.append(key, value);
  if (file) body.append('file', file as any);
  const response = await api.request({
    url: path,
    method,
    data: body,
    signal,
    headers: {'Content-Type': 'multipart/form-data'},
    onUploadProgress: event => {
      if (event.total)
        progress?.(Math.round((event.loaded * 100) / event.total));
    },
  });
  if (file?.temporary) NativeModules.MediaTools.deleteTemporaryMedia(file.uri);
  return response.data.data.attachmentId as string;
}

export function FilePicker({
  files,
  setFiles,
  photoOnly,
  appendPhotos = false,
  photoLabel = 'Choose profile photo',
  disabled,
}: {
  files: LocalFile[];
  setFiles: (files: LocalFile[]) => void;
  photoOnly?: boolean;
  appendPhotos?: boolean;
  photoLabel?: string;
  disabled?: boolean;
}) {
  async function choose(capture?: 'photo' | 'video') {
    try {
      const {
        data: {data: limits},
      } = await api.get('/media/limits');
      const picked: LocalFile[] = capture
        ? await NativeModules.MediaTools.captureMedia(
            capture === 'video',
            limits.bytes.VIDEO,
            limits.maxVideoSeconds,
          )
        : await NativeModules.MediaTools.pickMedia(!!photoOnly);
      if (!picked.length) return;
      const accepted: LocalFile[] = [];
      try {
        for (const file of picked) {
          const image = /^image\/(jpeg|png|webp)$/.test(file.type);
          const video = /^video\/(mp4|webm)$/.test(file.type);
          if (!image && !video && file.type !== 'application/pdf') {
            throw new Error('Choose a JPEG, PNG, WebP, MP4, WebM or PDF.');
          }
          const limit =
            limits.bytes[image ? 'IMAGE' : video ? 'VIDEO' : 'DOCUMENT'];
          if (image && file.size > limit) {
            const prepared = await NativeModules.MediaTools.prepareImage(
              file.uri,
              limit,
            );
            if (file.temporary)
              NativeModules.MediaTools.deleteTemporaryMedia(file.uri);
            accepted.push({
              ...prepared,
              name: `${(file.name || 'proof').replace(/\.[^.]*$/, '')}.jpg`,
              temporary: true,
            });
            continue;
          }
          if (file.size > limit)
            throw new Error(
              `${file.name} exceeds ${Math.round(limit / 1024 / 1024)} MB`,
            );
          if (
            video &&
            (await NativeModules.MediaTools.videoDuration(file.uri)) >
              limits.maxVideoSeconds
          ) {
            throw new Error(
              `Video duration must be at most ${limits.maxVideoSeconds} seconds`,
            );
          }
          accepted.push({...file, name: file.name || 'Attachment'});
        }
        if (photoOnly && !appendPhotos)
          files.forEach(existing => {
            if (existing.temporary)
              NativeModules.MediaTools.deleteTemporaryMedia(existing.uri);
          });
        setFiles(photoOnly && !appendPhotos ? accepted.slice(0, 1) : [...files, ...accepted]);
      } catch (error) {
        [...picked, ...accepted].forEach(file => {
          if (file.temporary)
            NativeModules.MediaTools.deleteTemporaryMedia(file.uri);
        });
        throw error;
      }
    } catch (error) {
      Alert.alert('Attachment', errorMessage(error));
    }
  }
  return (
    <View style={styles.field}>
      {files.map((file, index) => (
        <Action
          key={`${file.uri}-${index}`}
          title={`Remove ${file.name}`}
          disabled={disabled}
          onPress={() => {
            if (file.temporary)
              NativeModules.MediaTools.deleteTemporaryMedia(file.uri);
            setFiles(files.filter((_, i) => i !== index));
          }}
        />
      ))}
      <Action
        title={photoOnly ? photoLabel : 'Attach image, video or PDF'}
        disabled={disabled}
        onPress={() => choose()}
      />
      <View style={styles.options}>
        <Action
          title="Take photo"
          disabled={disabled}
          onPress={() => choose('photo')}
        />
        {!photoOnly && (
          <Action
            title="Record video"
            disabled={disabled}
            onPress={() => choose('video')}
          />
        )}
      </View>
    </View>
  );
}

export function Attachment({
  id,
  label = 'Open attachment',
}: {
  id: string;
  label?: string;
}) {
  const [source, setSource] = useState<{
    uri: string;
    headers: Record<string, string>;
  }>();
  const [busy, setBusy] = useState(false);

  async function open() {
    setBusy(true);
    try {
      const {
        data: {data: meta},
      } = await api.get(`/media/${id}/metadata`);
      const session = await getSavedSession();
      if (!session) return;
      const uri = `${API_BASE_URL}/media/${id}`;
      if (meta.mediaType === 'IMAGE') {
        setSource({
          uri,
          headers: {Authorization: `Bearer ${session.accessToken}`},
        });
      } else {
        await NativeModules.MediaTools.viewMedia(
          uri,
          session.accessToken,
          meta.mimeType,
        );
      }
    } catch (error) {
      Alert.alert('Attachment', errorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Action
        title={busy ? 'Opening…' : label}
        disabled={busy}
        onPress={open}
      />
      <Modal visible={!!source} onRequestClose={() => setSource(undefined)}>
        <View style={{flex: 1, backgroundColor: '#101827', padding: 16}}>
          <Image
            source={source}
            resizeMode="contain"
            style={{flex: 1}}
            onError={() => Alert.alert('Unable to display image')}
          />
          <Action title="Close" onPress={() => setSource(undefined)} />
        </View>
      </Modal>
    </>
  );
}

export function WorkerPhoto({id, name}: {id?: string; name: string}) {
  const user = useSelector((state: RootState) => state.auth.user);
  const [token, setToken] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  React.useEffect(() => {
    let active = true;
    setAttempt(0);
    getSavedSession()
      .then(s => {
        if (active) setToken(s?.accessToken);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [id, user]);
  const style = {width: 44, height: 44, borderRadius: 22};
  if (id && token && attempt < 2) {
    return (
      <Image
        style={style}
        source={{
          uri: `${API_BASE_URL}/media/${id}${
            attempt === 0 ? '/thumbnail' : ''
          }`,
          headers: {Authorization: `Bearer ${token}`},
        }}
        onError={() => setAttempt(value => value + 1)}
        accessibilityLabel={name}
      />
    );
  }
  return (
    <View
      style={[
        style,
        {
          backgroundColor: '#DBEAF2',
          alignItems: 'center',
          justifyContent: 'center',
        },
      ]}>
      <Text style={styles.label}>{name?.slice(0, 1).toUpperCase()}</Text>
    </View>
  );
}
