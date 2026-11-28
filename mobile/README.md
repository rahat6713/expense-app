# Android app

The same APK serves Admin, Foreman, and Worker accounts. It uses the API at `/api/v1` and stores sessions using Android Keystore. Workers sign in with their employee ID or mobile number and change the temporary password before opening the app.

## Local development

Install Node 20+, JDK 17, Android Studio, and the SDK, NDK, and CMake versions in `android/build.gradle`. Use the emulator or an authorized device.

```sh
npm ci
npm start
npm run android
```

Debug builds default to `http://10.0.2.2:5000/api/v1` for the Android emulator. For a physical development device, set `WORKER_EXPENSE_API_URL` to the reachable development API URL before building. `WORKER_EXPENSE_BUNDLE_DEBUG=true` bundles JavaScript into the debug APK for testing without Metro.

## Signed release

Create and safeguard an organization-controlled keystore. Keep an encrypted backup and store its credentials outside source control. In Android Studio, open `mobile/android`. Use the Gradle `assembleRelease` task with these environment variables or execute the same task from the terminal through `npm run build-apk`.

| Environment variable | Value |
| --- | --- |
| `WORKER_EXPENSE_API_URL` | Deployed HTTPS API URL ending in `/api/v1` |
| `RELEASE_STORE_FILE` | Absolute path to the organization keystore |
| `RELEASE_STORE_PASSWORD` | Keystore password |
| `RELEASE_KEY_ALIAS` | Signing key alias |
| `RELEASE_KEY_PASSWORD` | Signing key password |
| `APP_VERSION_CODE` | Integer higher than all distributed versions for every update |
| `APP_VERSION_NAME` | Version employees see |

The output is `android/app/build/outputs/apk/release/app-release.apk`. Verify the signature with `apksigner verify --print-certs` and compare the certificate with the organization’s known signing certificate before distributing. Use the same certificate and package name for updates.

## Employee installation and updates

1. Download the APK from the organization’s trusted distribution channel.
2. Open it from Downloads. If Android prompts for permission, enable **Install unknown apps** for the app opening the file and return to the installer. Turn that permission off after installation.
3. Open Worker Expense Management and sign in. Use the same installation flow for an update and leave the existing app installed so its account state is preserved.

Certified Android devices may apply developer verification during direct APK installation, with availability and enforcement varying by device, market, and rollout phase. Register the app and signing certificate through the Android Developer Console where applicable and check the current regional requirements before distribution. [Android developer verification guidance](https://developer.android.com/developer-verification/guides)

## Verification and troubleshooting

Run `npx tsc --noEmit` and `npm test -- --runInBand`. If sign-in fails before reaching the API, confirm the APK’s configured URL, the device’s network, the server’s certificate, and `/api/v1/health`. Start a new account with its temporary password before testing protected screens. Test at least one compatible Huawei device without Google Play Services before distributing to that device family.
