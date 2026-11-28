# Backend

Node.js, Express, TypeScript, Mongoose and MongoDB GridFS API.

## Run

1. Copy `.env.example` to `.env`.
2. Configure MongoDB and strong random JWT secrets.
3. `npm install`
4. `npm run init-admin`
5. `npm exec tsx scripts/seed-categories.ts`
6. `npm run dev`

Build and run production:

```bash
npm run build
npm start
```

## API

Health: `GET /api/v1/health`

Authentication: `/api/v1/auth`

Core resources include users, workers, foremen, transactions, general expenses, categories, dashboard, reports, notifications and audit logs.

Complaints: `/api/v1/complaints`

Media: `/api/v1/media/upload`, `/api/v1/media/:attachmentId`, `/api/v1/media/:attachmentId/metadata`

Admin storage: `/api/v1/storage`

Send `Authorization: Bearer <accessToken>` to protected endpoints.

## Financial integrity

Amounts use integer minor units. Transaction removal is soft-delete. Edits and removals require a reason and write an audit record. Foreman edits are restricted to records they created.

## GridFS

Use a dedicated `media` bucket. Uploads stream to `media.chunks` and attachment metadata is stored in `mediaAttachments`. Range requests are supported for downloads. Entity authorization is checked before any stream is opened.

## Backups

Use `mongodump` for all database collections and GridFS buckets. Restore with `mongorestore`, then verify that every attachment's `gridFsFileId` exists.
## Database and deployment

Use MongoDB Atlas or self-hosted MongoDB Community running as a replica set. The API commits financial writes and their audit entries in MongoDB transactions. For Atlas, create a database user restricted to the app database and restrict network access to the backend. For self-hosting, enable authentication, keep the MongoDB port on a private network, and configure a replica set before starting the backend. Set `NODE_ENV=production` and use separate random access and refresh secrets. Put the app behind an HTTPS reverse proxy and configure its upload limit to cover the largest permitted attachment plus multipart overhead.

Atlas Free allows 512 MB for data and indexes, including GridFS chunks and indexes. A 5 MB video uses roughly one percent of that allowance before overhead. The Free cluster has no managed backups, restricts throughput, and can pause after inactivity. Monitor the provider dashboard and run your own dumps. [Atlas Free cluster limits](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/) and [Atlas storage tiers](https://www.mongodb.com/docs/atlas/manage-clusters/)

Render Free can run the API behind managed TLS. It sleeps after 15 minutes without inbound traffic, can take around a minute to resume, and has limits on compute hours, outbound bandwidth and build minutes. Its local filesystem is ephemeral. Compare those limits and the proxy's request limits with expected media traffic before choosing it. Self-hosting on an existing machine with reliable power, disk, backups, and connectivity can avoid a hosting subscription. [Render Free service limits](https://render.com/docs/free)

## Backup, restore and migration

1. Stop writes while taking a consistent application-database dump. Run `scripts/backup-mongodb.sh` with the source URI and database name in the environment. Protect the output as production financial data.
2. Restore to an empty database with `mongorestore --uri "$TARGET_MONGODB_URI" --nsFrom 'source_db.*' --nsTo 'target_db.*' path/to/dump`. The dump must contain both the application collections and the entire GridFS bucket.
3. Compare counts for users, transactions, audit logs, attachment metadata and GridFS files/chunks. Use a MongoDB aggregation with `$lookup` from the attachment collection into `media.files`, matching `gridFsFileId` to `_id`. Investigate any missing files, then download representative image, video and PDF records through the authenticated API.
4. Use the same procedure to migrate from Atlas to self-hosted MongoDB. Change `MONGODB_URI` and `MONGODB_DATABASE` only after the restored application passes verification.

The API uses a unique index for mobile sign-in. If startup reports duplicate keys in an existing database, review duplicate user mobiles and resolve them before restarting. A restore or migration should preserve the account, worker and attachment ObjectIds.

## Testing

`npm run build` checks TypeScript. Run `npm test` for the HTTP health test. Set `TEST_MONGODB_URI` to a dedicated, disposable replica-set deployment to enable the workflow suite. The suite creates and drops its own test database. The workflow covers password change and token rotation, role checks, transaction creation and retry, removal and restoration, audit records, complaints, media authorization, and byte-range retrieval. A deployment check also requires testing Android installation, updates, and playback on representative devices.

New deployments use the collection names from the project requirements, including `workerProfiles`, `workerTransactions`, and `mediaAttachments`. If upgrading a deployment that used Mongoose’s lowercase collection names, set `LEGACY_MONGODB_COLLECTIONS=true` before running any app or bootstrap command. To migrate those names, restore an offline dump into a staging database with the required capitalizations, verify record counts and GridFS references, then point the app to the restored database with the compatibility variable unset.

The storage endpoint reports estimates using database data and index sizes. Set `STORAGE_ALLOWANCE_MB` to the actual deployment allowance. Emergency usage blocks new media uploads while financial records can still be saved without attachments. Explicit media removal hides the attachment and retains the binary for audit retention. Soft-deleting a financial record retains its attachments so an eligible restoration can make them accessible again. Staged uploads older than two hours are cleaned separately.

Image uploads use ImageMagick 6 `convert` for image dimensions and JPEG thumbnails. Video uploads use GStreamer `gst-discoverer-1.0` with MP4/H.264 and WebM decoders installed for duration validation. On Ubuntu or Debian, install `imagemagick`, `gstreamer1.0-plugins-base-apps`, `gstreamer1.0-plugins-good` and `gstreamer1.0-libav`. The backend uses bounded temporary files and streams originals and thumbnails into GridFS, then removes the temporary files. The integration suite also uses these utilities. Set `IMAGE_CONVERT_PATH` or `VIDEO_DISCOVERER_PATH` in environments that use a custom executable path.

## Render deployment

In Render, choose **New → Blueprint**, connect the GitHub repository, and select the `main` branch. The repository’s `render.yaml` configures a free Docker web service with `backend` as its root directory and `/api/v1/health` as the health check. The Docker image includes ImageMagick and GStreamer and reads the port supplied by Render.

Enter the Atlas connection string as `MONGODB_URI` when Render prompts for it. Render generates both JWT secrets. The Blueprint uses a fresh database named `worker_expense_live` in the supplied Atlas deployment. For a new database, leave `LEGACY_MONGODB_COLLECTIONS` unset or set it to `false`. Allow the service's outbound IP ranges in Atlas. Keep connection strings and passwords in the service environment or a local ignored file.

Initialize the live Admin and expense categories once from a trusted workstation. Explicitly set the intended live database connection and name in that terminal before running the bootstrap commands. Use `ADMIN001` or your chosen employee ID and a unique temporary password of at least 12 characters. The Admin must change it at first sign-in.

```sh
npm run init-admin
npm exec tsx scripts/seed-categories.ts
```

After deployment, check the HTTPS health endpoint and test sign-in and a sample attachment before building the APK against the hosted API.
