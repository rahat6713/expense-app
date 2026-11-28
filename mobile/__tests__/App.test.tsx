/**
 * @format
 */

import 'react-native';
import React from 'react';
import renderer from 'react-test-renderer';
import { it, jest, expect } from '@jest/globals';

jest.mock('react-redux', () => ({
  Provider: ({ children }: any) => children,
  useDispatch: () => () => {},
  useSelector: (selector: any) => selector({ auth: { user: null, loading: false } }),
}));
jest.mock('@react-navigation/native', () => ({ NavigationContainer: ({ children }: any) => children }));
jest.mock('@react-navigation/native-stack', () => ({ createNativeStackNavigator: () => ({ Navigator: ({ children }: any) => children, Screen: () => null }) }));
jest.mock('@react-navigation/bottom-tabs', () => ({ createBottomTabNavigator: () => ({ Navigator: ({ children }: any) => children, Screen: () => null }) }));
jest.mock('../src/api/client', () => ({ getSavedSession: async () => null }));
jest.mock('../src/config/i18n', () => ({ initI18n: async () => {} }));
jest.mock('../src/store/store', () => ({
  store: {},
  setUser: (payload: any) => ({ type: 'auth/setUser', payload }),
  setLoading: (payload: any) => ({ type: 'auth/setLoading', payload }),
  logout: () => ({ type: 'auth/logout' }),
}));

import App from '../App';

it('renders the application shell', () => {
  expect(renderer.create(<App />)).toBeDefined();
});
