import mongoose from "mongoose";
import { cleanupStagedMedia } from "./routes/media";
import { app } from "./app";
import { env } from "./config/env";
import {
  User,
  WorkerProfile,
  WorkerTransaction,
  GeneralExpense,
  ExpenseCategory,
  Complaint,
  ComplaintMessage,
  MediaAttachment,
  Attendance,
  ClientPayment,
  Notification,
  AuditLog,
  RefreshToken,
  AppSetting,
} from "./models/core";

async function start() {
  if (env.nodeEnv === "production") {
    const {
      JWT_ACCESS_SECRET: access,
      JWT_REFRESH_SECRET: refresh,
      MONGODB_URI: uri,
    } = process.env;
    if (
      !access ||
      !refresh ||
      access.length < 32 ||
      refresh.length < 32 ||
      access === refresh ||
      [access, refresh].some((secret) =>
        /replace-with|change-me/i.test(secret)
      ) ||
      !uri
    ) {
      throw new Error(
        "Set MONGODB_URI and two distinct random JWT secrets of at least 32 characters."
      );
    }
  }
  await mongoose.connect(env.mongoUri, {
    dbName: env.database,
    autoIndex: false,
    autoCreate: false,
  });
  if (process.env.LEGACY_MONGODB_COLLECTIONS !== "true") {
    for (const model of [
      WorkerProfile,
      WorkerTransaction,
      GeneralExpense,
      ExpenseCategory,
      ComplaintMessage,
      MediaAttachment,
      AuditLog,
      RefreshToken,
      AppSetting,
    ]) {
      const name = model.collection.name;
      const legacy = name.toLowerCase();
      if (
        name !== legacy &&
        (await mongoose.connection
          .db!.collection(legacy)
          .findOne({}, { projection: { _id: 1 } }))
      ) {
        throw new Error(
          `Existing ${legacy} data found. Set LEGACY_MONGODB_COLLECTIONS=true or migrate it to ${name}.`
        );
      }
    }
  }
  // Wait for uniqueness constraints before accepting writes.
  for (const model of [
    User,
    WorkerProfile,
    WorkerTransaction,
    GeneralExpense,
    ExpenseCategory,
    Complaint,
    ComplaintMessage,
    MediaAttachment,
    Attendance,
    ClientPayment,
    Notification,
    AuditLog,
    RefreshToken,
    AppSetting,
  ]) {
    await model.createCollection();
    await model.createIndexes();
  }
  let cleaning = false;
  async function cleanup() {
    if (cleaning) return;
    cleaning = true;
    try {
      await cleanupStagedMedia();
    } catch (error) {
      console.error("Staged media cleanup failed:", (error as Error).message);
    } finally {
      cleaning = false;
    }
  }
  void cleanup();
  setInterval(cleanup, 15 * 60_000).unref();
  app.listen(env.port, process.env.HOST || "0.0.0.0", () =>
    console.log(`Worker Expense API listening on port ${env.port}`)
  );
}

start().catch((error) => {
  console.error("Startup failed:", error.message);
  process.exit(1);
});
