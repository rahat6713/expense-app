import {NativeModules} from 'react-native';

export const API_BASE_URL =
  NativeModules.SecureStore?.apiBaseUrl ||
  (__DEV__ ? 'http://10.0.2.2:5000/api/v1' : '');
