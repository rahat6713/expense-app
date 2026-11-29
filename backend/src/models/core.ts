import mongoose, { Schema, Types } from "mongoose";

export type Role = "ADMIN" | "FOREMAN" | "WORKER" | "CLIENT";
const base = { timestamps: true, toJSON: { virtuals: true } };
const collection = (name: string) =>
  process.env.LEGACY_MONGODB_COLLECTIONS === "true" ? name.toLowerCase() : name;

const userSchema = new Schema(
  {
    employeeId: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true },
    mobile: { type: String, trim: true },
    passwordHash: { type: String, required: true, select: false },
    role: {
      type: String,
      enum: ["ADMIN", "FOREMAN", "WORKER", "CLIENT"],
      required: true,
      index: true,
    },
    preferredLanguage: {
      type: String,
      enum: ["en", "hi", "zh"],
      default: "en",
    },
    active: { type: Boolean, default: true, index: true },
    mustChangePassword: { type: Boolean, default: true },
    workerProfileId: { type: Types.ObjectId, ref: "WorkerProfile" },
    sessionVersion: { type: String, default: "" },
    refreshTokenHash: { type: String, select: false },
  },
  base
);
userSchema.index(
  { mobile: 1 },
  {
    name: "unique_login_mobile",
    unique: true,
    partialFilterExpression: { mobile: { $type: "string" } },
  }
);
export const User = mongoose.model("User", userSchema, collection("users"));

const workerSchema = new Schema(
  {
    workerId: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true, index: true },
    mobile: { type: String, index: true },
    designation: { type: String, required: true },
    assignedForeman: {
      type: Types.ObjectId,
      ref: "User",
      index: true,
    },
    joiningDate: { type: Date, required: true },
    address: String,
    notes: String,
    preferredLanguage: {
      type: String,
      enum: ["en", "hi", "zh"],
      default: "en",
    },
    profilePhotoAttachmentId: { type: Types.ObjectId, ref: "MediaAttachment" },
    accountStatus: {
      type: String,
      enum: ["ACTIVE", "INACTIVE"],
      default: "ACTIVE",
      index: true,
    },
    userId: { type: Types.ObjectId, ref: "User" },
    createdBy: { type: Types.ObjectId, ref: "User", required: true },
    isDeleted: { type: Boolean, default: false },
  },
  base
);
export const WorkerProfile = mongoose.model(
  "WorkerProfile",
  workerSchema,
  collection("workerProfiles")
);

const transactionSchema = new Schema(
  {
    transactionId: { type: String, required: true, unique: true, index: true },
    workerId: {
      type: Types.ObjectId,
      ref: "WorkerProfile",
      required: true,
      index: true,
    },
    amountMinor: {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isSafeInteger,
    },
    currency: {
      type: String,
      required: true,
      default: "AED",
      uppercase: true,
      match: /^[A-Z]{3}$/,
    },
    transactionType: {
      type: String,
      enum: ["DIRECT_PAYMENT", "WORKER_EXPENSE", "REIMBURSEMENT", "DEDUCTION"],
      required: true,
      index: true,
    },
    category: { type: String, required: true, index: true },
    paymentMethod: {
      type: String,
      enum: ["CASH", "BANK_TRANSFER", "ONLINE_PAYMENT", "CHEQUE", "OTHER"],
      required: true,
    },
    paymentDate: { type: Date, required: true, index: true },
    description: String,
    referenceNumber: String,
    idempotencyKey: { type: String, index: true, unique: true, sparse: true },
    attachments: [{ type: Types.ObjectId, ref: "MediaAttachment" }],
    createdBy: {
      type: Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    creatorRole: { type: String, enum: ["ADMIN", "FOREMAN"], required: true },
    status: {
      type: String,
      enum: ["ACTIVE", "REMOVED"],
      default: "ACTIVE",
      index: true,
    },
    isDeleted: { type: Boolean, default: false, index: true },
    removalReason: String,
    modificationHistory: [
      {
        at: Date,
        userId: Types.ObjectId,
        action: String,
        previousValues: Schema.Types.Mixed,
        reason: String,
      },
    ],
  },
  { ...base, optimisticConcurrency: true }
);
transactionSchema.index({ workerId: 1, paymentDate: -1 });
export const WorkerTransaction = mongoose.model(
  "WorkerTransaction",
  transactionSchema,
  collection("workerTransactions")
);

const expenseSchema = new Schema(
  {
    expenseId: { type: String, required: true, unique: true, index: true },
    idempotencyKey: { type: String, unique: true, sparse: true, select: false },
    title: { type: String, required: true },
    category: { type: String, required: true, index: true },
    amountMinor: {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isSafeInteger,
    },
    currency: {
      type: String,
      required: true,
      default: "AED",
      uppercase: true,
      match: /^[A-Z]{3}$/,
    },
    expenseDate: { type: Date, required: true, index: true },
    supplierName: String,
    invoiceNumber: String,
    paymentMethod: {
      type: String,
      required: true,
      enum: ["CASH", "BANK_TRANSFER", "ONLINE_PAYMENT", "CHEQUE", "OTHER"],
    },
    description: String,
    attachments: [{ type: Types.ObjectId, ref: "MediaAttachment" }],
    createdBy: { type: Types.ObjectId, ref: "User", required: true },
    isDeleted: { type: Boolean, default: false },
    removalReason: String,
  },
  { ...base, optimisticConcurrency: true }
);
export const GeneralExpense = mongoose.model(
  "GeneralExpense",
  expenseSchema,
  collection("generalExpenses")
);

const categorySchema = new Schema(
  {
    code: { type: String, required: true, unique: true },
    type: { type: String, enum: ["WORKER", "GENERAL"], required: true },
    name: { type: String, required: true },
    active: { type: Boolean, default: true },
  },
  base
);
export const ExpenseCategory = mongoose.model(
  "ExpenseCategory",
  categorySchema,
  collection("expenseCategories")
);

const complaintSchema = new Schema(
  {
    complaintId: { type: String, required: true, unique: true, index: true },
    workerId: {
      type: Types.ObjectId,
      ref: "WorkerProfile",
      required: true,
      index: true,
    },
    title: { type: String, required: true },
    category: { type: String, required: true },
    description: { type: String, required: true },
    relatedTransactionId: { type: Types.ObjectId, ref: "WorkerTransaction" },
    disputedAmountMinor: Number,
    status: {
      type: String,
      enum: [
        "OPEN",
        "UNDER_REVIEW",
        "AWAITING_WORKER_RESPONSE",
        "RESOLVED",
        "REJECTED",
        "REOPENED",
      ],
      default: "OPEN",
      index: true,
    },
    attachments: [{ type: Types.ObjectId, ref: "MediaAttachment" }],
    raisedBy: { type: Types.ObjectId, ref: "User", required: true },
    assignedTo: { type: Types.ObjectId, ref: "User" },
  },
  base
);
export const Complaint = mongoose.model(
  "Complaint",
  complaintSchema,
  collection("complaints")
);

const messageSchema = new Schema(
  {
    complaintId: {
      type: Types.ObjectId,
      ref: "Complaint",
      required: true,
      index: true,
    },
    senderId: { type: Types.ObjectId, ref: "User", required: true },
    senderName: { type: String, required: true },
    senderRole: {
      type: String,
      enum: ["ADMIN", "FOREMAN", "WORKER"],
      required: true,
    },
    message: { type: String, required: true },
    attachments: [{ type: Types.ObjectId, ref: "MediaAttachment" }],
  },
  base
);
export const ComplaintMessage = mongoose.model(
  "ComplaintMessage",
  messageSchema,
  collection("complaintMessages")
);

export const Attendance = mongoose.model(
  "Attendance",
  new Schema(
    {
      date: { type: String, required: true, index: true },
      // New records reserve the date even when an upload races another request.
      dayKey: { type: String, unique: true, sparse: true },
      createdBy: { type: Types.ObjectId, ref: "User", required: true },
      presentWorkerIds: [{ type: Types.ObjectId, ref: "WorkerProfile" }],
      markedWorkerIds: [{ type: Types.ObjectId, ref: "WorkerProfile" }],
      attachments: [{ type: Types.ObjectId, ref: "MediaAttachment" }],
    },
    base
  ),
  "attendance"
);

const clientPaymentSchema = new Schema(
  {
    createdBy: { type: Types.ObjectId, ref: "User", required: true },
    adminId: { type: Types.ObjectId, ref: "User", required: true, index: true },
    amountMinor: { type: Number, required: true, min: 1 },
    currency: { type: String, required: true },
    paymentDate: { type: Date, required: true, index: true },
    requestId: { type: String, required: true, select: false },
    attachments: [{ type: Types.ObjectId, ref: "MediaAttachment" }],
  },
  base
);
clientPaymentSchema.index({ createdBy: 1, requestId: 1 }, { unique: true });
export const ClientPayment = mongoose.model(
  "ClientPayment",
  clientPaymentSchema,
  "clientPayments"
);

const mediaSchema = new Schema(
  {
    gridFsFileId: {
      type: Types.ObjectId,
      required: true,
      unique: true,
      index: true,
    },
    originalName: { type: String, required: true },
    generatedName: String,
    mimeType: { type: String, required: true },
    fileSize: { type: Number, required: true },
    mediaType: {
      type: String,
      enum: ["IMAGE", "VIDEO", "DOCUMENT"],
      required: true,
      index: true,
    },
    entityType: {
      type: String,
      enum: [
        "WORKER_PROFILE",
        "ATTENDANCE",
        "CLIENT_PAYMENT",
        "WORKER_TRANSACTION",
        "GENERAL_EXPENSE",
        "COMPLAINT",
        "COMPLAINT_MESSAGE",
      ],
      required: true,
      index: true,
    },
    entityId: { type: Types.ObjectId, index: true },
    workerId: { type: Types.ObjectId, ref: "WorkerProfile", index: true },
    uploadedBy: { type: Types.ObjectId, ref: "User", required: true },
    uploaderRole: {
      type: String,
      enum: ["ADMIN", "FOREMAN", "WORKER", "CLIENT"],
      required: true,
    },
    checksum: String,
    thumbnailId: Types.ObjectId,
    thumbnailSize: Number,
    imageDimensions: Schema.Types.Mixed,
    videoDuration: Number,
    status: {
      type: String,
      enum: ["STAGED", "ACTIVE", "ORPHANED", "DELETED"],
      default: "STAGED",
      index: true,
    },
  },
  base
);
export const MediaAttachment = mongoose.model(
  "MediaAttachment",
  mediaSchema,
  collection("mediaAttachments")
);

const notificationSchema = new Schema(
  {
    recipientId: {
      type: Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    title: { type: String, required: true },
    body: { type: String, required: true },
    type: { type: String, required: true },
    relatedEntityType: String,
    relatedEntityId: { type: Types.ObjectId },
    read: { type: Boolean, default: false, index: true },
  },
  base
);
export const Notification = mongoose.model(
  "Notification",
  notificationSchema,
  collection("notifications")
);

const auditSchema = new Schema(
  {
    userId: { type: Types.ObjectId, ref: "User", required: true, index: true },
    userName: String,
    userRole: String,
    action: { type: String, required: true, index: true },
    affectedRecordId: { type: Types.ObjectId },
    previousValues: Schema.Types.Mixed,
    updatedValues: Schema.Types.Mixed,
    reason: String,
  },
  base
);
export const AuditLog = mongoose.model(
  "AuditLog",
  auditSchema,
  collection("auditLogs")
);

const refreshSchema = new Schema(
  {
    userId: { type: Types.ObjectId, ref: "User", required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    expiresAt: {
      type: Date,
      required: true,
      index: true,
    },
    revokedAt: Date,
    userAgent: String,
    ip: String,
  },
  { timestamps: true }
);
export const RefreshToken = mongoose.model(
  "RefreshToken",
  refreshSchema,
  collection("refreshTokens")
);

const settingSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    value: Schema.Types.Mixed,
  },
  { timestamps: true }
);
export const AppSetting = mongoose.model(
  "AppSetting",
  settingSchema,
  collection("appSettings")
);
