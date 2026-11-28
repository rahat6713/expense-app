# Architecture

The Android app sends API requests over HTTPS. Express validates the JWT, checks that the account and session are still active, and resolves the caller’s role and record ownership before reaching Mongoose or GridFS. Temporary-password sessions can change the password or sign out. Node.js is the only component that connects to MongoDB.

## Access

| Resource | Admin | Foreman | Worker |
| --- | --- | --- | --- |
| Accounts | Create Admin, Foreman and Worker accounts, manage Foremen and workers, assign and transfer workers, reset passwords | Create and update assigned workers | View own account and update password or language |
| Worker financial records | Read, create, edit, remove and restore | Read assigned workers' records and modify eligible own entries | Read own transactions and download own statement |
| General expenses | Read and manage | Read | No access |
| Complaints | Read, respond and decide final status | Read and respond to assigned workers, update review status | Submit, read, reply and reopen eligible own complaints |
| Attachments | Read application records and manage evidence visibility | Read authorized media and add eligible attachments | Read own media and attach files to own complaints or replies |
| Administration | Manage categories and settings, view audit and storage, export financial records | View scoped reports | No access |

## MongoDB records

A user has one role. A Worker user links to one document in `workerProfiles`, and each profile can reference an assigned Foreman. `workerTransactions` reference the worker and creator. `generalExpenses` remain independent of worker profiles. `complaints` reference a worker and can reference an authorized transaction. `complaintMessages` reference the complaint and sender. Recipients in `notifications` and actors in `auditLogs` reference user accounts.

The other application collections are `users`, `expenseCategories`, `mediaAttachments`, `refreshTokens` and `appSettings`. The GridFS bucket has `media.files` for file metadata and `media.chunks` for bytes. Each attachment references its original GridFS file and, for processed images, its thumbnail. Attachment references in transactions and complaints use ObjectIds.

Existing installations using the original lowercase collection names can keep them by opting into the compatibility setting. The backend detects existing lowercase data before bringing up a new-format deployment. See [database setup and migration](../backend/README.md).

## Financial calculations and retention

Amounts are stored and aggregated in integer minor units, then displayed with two decimal places for the supported financial entry format. Dashboards group each currency separately. Workers’ received amounts count direct payments. Worker expenses, reimbursements and deductions have their own totals. General expenses contribute to overall expenditure, alongside direct payments, worker expenses and reimbursements. Reporting periods use the configured business timezone and stored dates are UTC.

Financial mutations and their audit entries commit in MongoDB transactions. Edits, removals and restorations require a reason. Worker transaction deletion is reversible by Admin. Account deactivation preserves financial and complaint history. Soft-deleted financial evidence and explicitly hidden media are retained in MongoDB without automatic expiry. Incomplete staged uploads are the only attachments eligible for automatic cleanup.

## Media flow

Android’s system picker or camera provides a local file URI. For oversized images the app attempts bounded JPEG compression. The multipart API stores each upload in a temporary file, resolves its target and permissions from MongoDB and checks the actual file signature, configured size, and applicable image dimensions or video duration. It streams completed files into GridFS and attaches them to the authorized entity. Files enter a staged state and only become available when the entity association succeeds.

Media requests repeat the role and record checks before a stream or thumbnail is opened. Video downloads support single byte ranges and return the corresponding `Content-Range`. Media streams use private no-store cache headers. Installation, infrastructure, retention operations and backup procedures are in the [Android guide](../mobile/README.md) and [backend guide](../backend/README.md).

## Verification scope

The API suite runs against a disposable MongoDB replica set and exercises account setup, forced password changes, refresh rotation, role boundaries, dashboard totals, worker statements, financial audit, complaints and GridFS images, thumbnails, WebM byte ranges and PDF retrieval. Android smoke checks cover APK installation, updating over an installed version, the first-login password change and entering the Admin dashboard. The Gradle release path has been exercised with a temporary QA signing key.

Employee distribution requires a deployed HTTPS API origin and the organization’s signing certificate. Production hosting, physical Huawei compatibility, and complete on-device playback and camera testing remain release checks. Some administrative labels and API error messages fall back to English. Android capture requests a small video, and existing videos that exceed the limits must be shortened or compressed before selection.
