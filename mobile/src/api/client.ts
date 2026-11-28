import axios from 'axios';
import {secureGet, secureSet, secureRemove} from '../config/secureStore';
import {API_BASE_URL} from '../config/api';
import {logout, setUser, store} from '../store/store';

type Session = {accessToken: string; refreshToken: string; user: any};
const transport = axios.create({baseURL: API_BASE_URL, timeout: 30000});
export const api = axios.create({baseURL: API_BASE_URL, timeout: 30000});
let refreshing: Promise<Session> | undefined;
let sessionVersion = 0;

export async function getSavedSession(): Promise<Session | null> {
  const stored = await secureGet('session');
  if (stored) return JSON.parse(stored);
  const [accessToken, refreshToken, user] = await Promise.all([
    secureGet('access'),
    secureGet('refresh'),
    secureGet('user'),
  ]);
  return accessToken && refreshToken && user
    ? {accessToken, refreshToken, user: JSON.parse(user)}
    : null;
}

export async function saveSession(
  accessToken: string,
  refreshToken: string,
  user: any,
) {
  sessionVersion++;
  await secureSet('session', JSON.stringify({accessToken, refreshToken, user}));
}

export async function clearSession() {
  sessionVersion++;
  await Promise.all(['access', 'refresh', 'user'].map(secureRemove));
  await secureRemove('session');
}

api.interceptors.request.use(async config => {
  const session = await getSavedSession();
  if (session && config.url !== '/auth/login') {
    config.headers.Authorization = `Bearer ${session.accessToken}`;
  }
  return config;
});

api.interceptors.response.use(undefined, async error => {
  const config = error.config;
  if (!config || config.sessionRetried || config.url === '/auth/login')
    throw error;
  const code = error.response?.data?.error?.code;
  if (code === 'ACCOUNT_INACTIVE' || code === 'SESSION_INVALID') {
    await clearSession();
    store.dispatch(logout());
    throw error;
  }
  if (error.response?.status !== 401 || !config.headers.Authorization)
    throw error;

  config.sessionRetried = true;
  const current = await getSavedSession();
  if (!current) throw error;
  if (config.headers.Authorization !== `Bearer ${current.accessToken}`)
    return api(config);
  if (!refreshing) {
    const version = sessionVersion;
    refreshing = transport
      .post('/auth/refresh', {refreshToken: current.refreshToken})
      .then(async response => {
        const session = response.data.data as Session;
        if (version !== sessionVersion) throw new Error('Session changed');
        await saveSession(
          session.accessToken,
          session.refreshToken,
          session.user,
        );
        store.dispatch(setUser(session.user));
        return session;
      })
      .catch(async refreshError => {
        if (
          version === sessionVersion &&
          [400, 401].includes(refreshError.response?.status)
        ) {
          await clearSession();
          store.dispatch(logout());
        }
        throw refreshError;
      })
      .finally(() => {
        refreshing = undefined;
      });
  }
  await refreshing;
  return api(config);
});
