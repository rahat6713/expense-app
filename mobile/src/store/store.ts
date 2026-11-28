import {configureStore, createSlice, PayloadAction} from '@reduxjs/toolkit';
type Auth = {user: any | null; loading: boolean};
const auth = createSlice({
  name: 'auth',
  initialState: {user: null, loading: true} as Auth,
  reducers: {
    setUser(s, a: PayloadAction<any>) {
      s.user = a.payload;
      s.loading = false;
    },
    setLoading(s, a: PayloadAction<boolean>) {
      s.loading = a.payload;
    },
    logout(s) {
      s.user = null;
      s.loading = false;
    },
  },
});
export const {setUser, setLoading, logout} = auth.actions;
export const store = configureStore({reducer: {auth: auth.reducer}});
export type RootState = ReturnType<typeof store.getState>;
