# Worker & Expense Management

A monorepo containing a React Native Android application and an Express/TypeScript/MongoDB backend for Admin, Foreman and Worker roles.

## Architecture

- `mobile/`: one APK, role-based React Native UI, Redux Toolkit, React Navigation, i18next and Android Keystore-backed Keychain storage.
- `backend/`: REST API, JWT/refresh sessions, Mongoose, role and record authorization, audit logs and MongoDB GridFS media.
- MongoDB is the only application database and permanent media store.

## Quick start

### Backend

```bash
cd backend
cp .env.example .env
npm install
npm run init-admin
npm exec tsx scripts/seed-categories.ts
npm run dev
```

Set `MONGODB_URI`, JWT secrets and initial Admin values before starting. In development MongoDB may be local or Atlas.

### Mobile

Use the development emulator URL or set `WORKER_EXPENSE_API_URL` for another backend, then:

```bash
cd mobile
npm install
npx react-native start
npx react-native run-android
```

## Security boundaries

The backend independently verifies roles and account status on every protected request. Worker and Foreman record access is filtered server-side. GridFS downloads require authenticated attachment authorization.

## Deployment

Use HTTPS. Generate MongoDB and JWT secrets outside Git. Run MongoDB as a replica set. Back up MongoDB collections and GridFS in the same dump. Keep the Android release keystore outside the repository.

See `docs/` and component README files for setup and operations.
## Guides

- [Architecture and verification scope](docs/architecture.md)
- [Backend deployment and recovery](backend/README.md)
- [Android builds and direct installation](mobile/README.md)
