import {NativeModules} from 'react-native';
const SecureStore = NativeModules.SecureStore as {
  setItem(key: string, value: string): Promise<boolean>;
  getItem(key: string): Promise<string | null>;
  removeItem(key: string): Promise<boolean>;
};
export async function secureSet(key: string, value: string) {
  await SecureStore.setItem(key, value);
}
export async function secureGet(key: string) {
  return SecureStore.getItem(key);
}
export async function secureRemove(key: string) {
  await SecureStore.removeItem(key);
}
