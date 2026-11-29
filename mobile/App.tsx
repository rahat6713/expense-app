/**
 * Sample React Native App
 * https://github.com/facebook/react-native
 *
 * @format
 */

import React, {useEffect, useState} from 'react';
import {Provider, useDispatch, useSelector} from 'react-redux';
import {ActivityIndicator, AppState, useColorScheme, View} from 'react-native';
import {
  DarkTheme,
  DefaultTheme,
  NavigationContainer,
} from '@react-navigation/native';
import {createNativeStackNavigator} from '@react-navigation/native-stack';
import {createBottomTabNavigator} from '@react-navigation/bottom-tabs';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {useTranslation} from 'react-i18next';
import {initI18n, setLanguage} from './src/config/i18n';
import {store, RootState, setUser, setLoading} from './src/store/store';
import {api, getSavedSession} from './src/api/client';
import LoginScreen from './src/screens/LoginScreen';
import DashboardScreen from './src/screens/DashboardScreen';
import WorkersScreen from './src/screens/WorkersScreen';
import PaymentsScreen, {
  GeneralExpensesScreen,
} from './src/screens/PaymentsScreen';
import AttendanceScreen from './src/screens/AttendanceScreen';
import OperationsScreen from './src/screens/OperationsScreen';
import ComplaintsScreen from './src/screens/ComplaintsScreen';
import NotificationsScreen from './src/screens/NotificationsScreen';
import ProfileScreen from './src/screens/ProfileScreen';

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();

function Tabs() {
  const {t} = useTranslation();
  const u = useSelector((s: RootState) => s.auth.user);
  const [unread, setUnread] = useState(0);
  const client = u?.role === 'CLIENT';
  useEffect(() => {
    if (client) return;
    let active = true;
    function sync() {
      if (AppState.currentState !== 'active') return;
      api
        .get('/notifications', {params: {page: 1}})
        .then(response => {
          if (active) setUnread(response.data.meta.unread);
        })
        .catch(() => {});
    }
    sync();
    const timer = setInterval(sync, 60000);
    const subscription = AppState.addEventListener('change', sync);
    return () => {
      active = false;
      clearInterval(timer);
      subscription.remove();
    };
  }, [client]);
  if (client) {
    return (
      <Tab.Navigator
        screenOptions={{
          headerStyle: {backgroundColor: '#13283F'},
          headerTintColor: '#FFF',
        }}>
        <Tab.Screen
          name="Payments"
          component={PaymentsScreen}
          options={{title: t('common.payments')}}
        />
        <Tab.Screen
          name="Profile"
          component={ProfileScreen}
          options={{title: t('common.profile')}}
        />
      </Tab.Navigator>
    );
  }
  return (
    <Tab.Navigator
      screenOptions={{
        headerStyle: {backgroundColor: '#13283F'},
        headerTintColor: '#FFF',
        tabBarActiveTintColor: '#176B87',
        tabBarIcon: () => null,
        tabBarLabelStyle: {fontSize: 11, fontWeight: '600'},
      }}>
      <Tab.Screen
        name="Dashboard"
        options={{title: t('common.dashboard')}}
        component={DashboardScreen}
      />
      {u?.role !== 'WORKER' && (
        <Tab.Screen
          name="Workers"
          options={{title: t('common.workers')}}
          component={WorkersScreen}
        />
      )}
      <Tab.Screen
        name="Payments"
        options={{title: t('common.payments')}}
        component={PaymentsScreen}
      />
      <Tab.Screen
        name="Complaints"
        options={{title: t('common.complaints')}}
        component={ComplaintsScreen}
      />
      <Tab.Screen
        name="Notifications"
        options={{
          title: t('common.notifications'),
          tabBarBadge: unread || undefined,
        }}
        component={NotificationsScreen}
      />
      {u?.role !== 'WORKER' && (
        <>
          <Tab.Screen
            name="Expenses"
            component={GeneralExpensesScreen}
            options={{
              title: t('common.expenses'),
              tabBarItemStyle: {display: 'none'},
              tabBarButton: () => null,
            }}
          />
          <Tab.Screen
            name="Operations"
            component={OperationsScreen}
            options={{
              title: t('dashboard.reports'),
              tabBarItemStyle: {display: 'none'},
              tabBarButton: () => null,
            }}
          />
        </>
      )}
      {(u?.role === 'ADMIN' || u?.role === 'WORKER') && (
        <Tab.Screen
          name="Attendance"
          component={AttendanceScreen}
          options={{title: t('ui.Attendance', {defaultValue: 'Attendance'})}}
        />
      )}
      <Tab.Screen
        name="Profile"
        options={{title: t('common.profile')}}
        component={ProfileScreen}
      />
    </Tab.Navigator>
  );
}

function Root() {
  const d = useDispatch(),
    u = useSelector((s: RootState) => s.auth.user),
    loading = useSelector((s: RootState) => s.auth.loading),
    [ready, setReady] = useState(false);
  useEffect(() => {
    initI18n()
      .then(async () => {
        const session = await getSavedSession();
        if (session?.user) {
          await setLanguage(session.user.preferredLanguage ?? 'en');
          d(setUser(session.user));
        } else d(setLoading(false));
      })
      .catch(() => d(setLoading(false)))
      .finally(() => setReady(true));
  }, [d]);
  if (!ready || loading)
    return (
      <View style={{flex: 1, justifyContent: 'center'}}>
        <ActivityIndicator size="large" />
      </View>
    );
  return u ? (
    u.mustChangePassword ? (
      <ProfileScreen />
    ) : (
      <Tabs />
    )
  ) : (
    <Stack.Navigator>
      <Stack.Screen
        name="Login"
        component={LoginScreen}
        options={{headerShown: false}}
      />
    </Stack.Navigator>
  );
}

export default function App() {
  const theme = useColorScheme() === 'dark' ? DarkTheme : DefaultTheme;
  return (
    <Provider store={store}>
      <SafeAreaProvider>
        <NavigationContainer theme={theme}>
          <Root />
        </NavigationContainer>
      </SafeAreaProvider>
    </Provider>
  );
}
