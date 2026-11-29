import mongoose from "mongoose";
import { env } from "../config/env";
import { AppSetting, Complaint } from "../models/core";
import {
  databaseBytes,
  storageAllowance,
  storageLevel,
} from "../utils/storage";
import { asyncRouter } from "../utils/router";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { authenticate, authenticateClientAccess, authorize, AuthedRequest } from "../middleware/auth";
import {
  User,
  ClientPayment,
  WorkerProfile,
  WorkerTransaction,
  GeneralExpense,
  ExpenseCategory,
  AuditLog,
  Notification,
  RefreshToken,
} from "../models/core";
import { ok, fail } from "../utils/response";
import { audit } from "../utils/audit";
import {
  generateWorkerId,
  generateTransactionId,
  generateExpenseId,
} from "../utils/id";
const r = asyncRouter();
async function currentCurrency() {
  const setting = await AppSetting.findOne({ key: "defaultCurrency" }).lean();
  return typeof setting?.value === "string" && /^[A-Z]{3}$/.test(setting.value)
    ? setting.value
    : env.currency;
}
function literalSearch(value: string) {
  return new RegExp(
    value
      .trim()
      .slice(0, 100)
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    "i"
  );
}
mongoose.set("transactionAsyncLocalStorage", true);
const atomic = <T>(operation: () => Promise<T>) =>
  mongoose.connection.transaction(operation);
const duplicateKey = (error: any, res: any) => {
  if (error?.code === 11000)
    return fail(res, 409, "DUPLICATE", "A unique record already exists");
  throw error;
};

r.get("/users/me", authenticateClientAccess, async (req: AuthedRequest, res) =>
  ok(res, {
    id: req.user._id,
    name: req.user.name,
    employeeId: req.user.employeeId,
    role: req.user.role,
    preferredLanguage: req.user.preferredLanguage,
    mustChangePassword: req.user.mustChangePassword,
  })
);
r.put("/users/me/language", authenticateClientAccess, async (req: AuthedRequest, res) => {
  if (!["en", "hi", "zh"].includes(req.body.language))
    return fail(res, 400, "VALIDATION", "Unsupported language");
  req.user.preferredLanguage = req.body.language;
  await req.user.save();
  return ok(res, { language: req.user.preferredLanguage });
});

function createStaffAccount(role: "ADMIN" | "FOREMAN" | "CLIENT") {
  return async (req: AuthedRequest, res: import("express").Response) => {
    try {
      const { name, mobile, preferredLanguage = "en" } = req.body ?? {};
      if (
        typeof name !== "string" ||
        !name.trim() ||
        typeof mobile !== "string" ||
        !mobile.trim()
      )
        return fail(res, 400, "VALIDATION", "Name and mobile are required");
      const employeeId = `${{ ADMIN: "ADM", FOREMAN: "FOR", CLIENT: "CLI" }[role]}-${crypto
        .randomBytes(6)
        .toString("hex")
        .toUpperCase()}`;
      const temporaryPassword = crypto.randomBytes(12).toString("base64url");
      const passwordHash = await bcrypt.hash(temporaryPassword, 12);
      const user = await atomic(async () => {
        const account = await User.create({
          employeeId,
          name: name.trim(),
          mobile: mobile.trim(),
          passwordHash,
          role,
          preferredLanguage,
          active: true,
          mustChangePassword: true,
        });
        await audit(
          req.user,
          `CREATE_${role}`,
          account._id,
          null,
          { name: account.name, mobile: account.mobile, role },
          "Account created"
        );
        return account;
      });
      return ok(
        res,
        {
          id: user._id,
          employeeId,
          name: user.name,
          mobile: user.mobile,
          role,
          temporaryPassword,
        },
        "Account created"
      );
    } catch (error) {
      return duplicateKey(error, res);
    }
  };
}

r.post(
  "/foremen",
  authenticate,
  authorize("ADMIN"),
  createStaffAccount("FOREMAN")
);
r.post(
  "/users",
  authenticate,
  authorize("ADMIN"),
  async (req: AuthedRequest, res) => {
    const role = req.body?.role;
    if (role !== "ADMIN" && role !== "FOREMAN" && role !== "CLIENT")
      return fail(res, 400, "VALIDATION", "Select Admin, Foreman or Client");
    return createStaffAccount(role)(req, res);
  }
);
r.get(
  "/client-payments/admins",
  authenticateClientAccess,
  authorize("CLIENT"),
  async (_req, res) => {
    const admins = await User.find({ role: "ADMIN", active: true })
      .select("name employeeId")
      .sort({ name: 1, employeeId: 1 })
      .lean();
    return ok(res, { admins, currency: await currentCurrency() });
  }
);

r.get(
  "/client-payments/clients",
  authenticate,
  authorize("ADMIN"),
  async (req: AuthedRequest, res) => {
    const clientIds = await ClientPayment.distinct("createdBy", { adminId: req.user._id });
    const clients = await User.find({ _id: { $in: clientIds } })
      .select("name employeeId")
      .sort({ name: 1, employeeId: 1 })
      .lean();
    return ok(res, clients);
  }
);

r.get(
  "/client-payments",
  authenticateClientAccess,
  authorize("ADMIN", "CLIENT"),
  async (req: AuthedRequest, res) => {
    const clientId = req.query.client;
    if (clientId !== undefined &&
      (typeof clientId !== "string" || !mongoose.isObjectIdOrHexString(clientId)))
      return fail(res, 400, "VALIDATION", "Invalid client");
    const dates = reportDates(req.query.startDate, req.query.endDate);
    const scope = {
      ...(req.user.role === "ADMIN"
        ? { adminId: req.user._id, ...(clientId && { createdBy: clientId }) }
        : { createdBy: req.user._id }),
      ...(dates && { paymentDate: dates }),
    };
    const page = Math.max(1, Math.min(100000, Math.floor(Number(req.query.page) || 1)));
    const limit = 25;
    const [items, total] = await Promise.all([
      ClientPayment.find(scope)
        .populate("adminId createdBy", "name employeeId")
        .sort({ paymentDate: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      ClientPayment.countDocuments(scope),
    ]);
    return ok(res, items, "Client payments retrieved", { page, pages: Math.ceil(total / limit) });
  }
);

r.post(
  "/client-payments",
  authenticateClientAccess,
  authorize("CLIENT"),
  async (req: AuthedRequest, res) => {
    const { adminId, amountMinor, paymentDate, requestId } = req.body ?? {};
    const date = typeof paymentDate === "string" ? new Date(paymentDate) : null;
    if (
      typeof adminId !== "string" || !mongoose.isObjectIdOrHexString(adminId) ||
      !Number.isSafeInteger(amountMinor) || amountMinor < 1 ||
      !date || !Number.isFinite(date.valueOf()) ||
      typeof requestId !== "string" || !/^[a-z0-9-]{1,100}$/i.test(requestId)
    ) return fail(res, 400, "VALIDATION", "Select an admin and enter a valid amount and date");

    const key = { createdBy: req.user._id, requestId };
    const previous = await ClientPayment.findOne(key);
    if (previous) return ok(res, previous);
    if (!await User.exists({ _id: adminId, role: "ADMIN", active: true }))
      return fail(res, 400, "VALIDATION", "Select an active admin");
    try {
      const payment = await ClientPayment.create({
        ...key, adminId, amountMinor, paymentDate: date, currency: await currentCurrency(),
      });
      const result = payment.toObject();
      return ok(res, { _id: result._id });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      const existing = await ClientPayment.findOne(key);
      if (!existing) throw error;
      return ok(res, existing);
    }
  }
);

r.get("/foremen", authenticate, authorize("ADMIN"), async (req, res) => {
  const users = await User.find({ role: "FOREMAN" }).select(
    "name mobile employeeId active"
  );
  return ok(res, users);
});
r.put(
  "/foremen/:id",
  authenticate,
  authorize("ADMIN"),
  async (req: AuthedRequest, res) => {
    const u = await User.findOne({ _id: req.params.id, role: "FOREMAN" });
    if (!u) return fail(res, 404, "NOT_FOUND", "Foreman not found");
    const old = { name: u.name, mobile: u.mobile, active: u.active };
    if (req.body.active === false) u.sessionVersion = crypto.randomUUID();
    Object.assign(
      u,
      req.body.name ? { name: req.body.name } : {},
      req.body.mobile ? { mobile: req.body.mobile } : {},
      typeof req.body.active === "boolean" ? { active: req.body.active } : {}
    );
    await u.save();
    await audit(
      req.user,
      "UPDATE_FOREMAN",
      u._id,
      old,
      { name: u.name, mobile: u.mobile, active: u.active },
      req.body.reason || "Foreman details updated"
    );
    return ok(res, {
      id: u._id,
      name: u.name,
      mobile: u.mobile,
      employeeId: u.employeeId,
      active: u.active,
    });
  }
);
r.post(
  "/users/:id/reset-password",
  authenticate,
  authorize("ADMIN"),
  async (req: AuthedRequest, res) => {
    const u = await User.findById(req.params.id);
    if (!u) return fail(res, 404, "NOT_FOUND", "User not found");
    const temp = crypto.randomBytes(12).toString("base64url");
    u.passwordHash = await bcrypt.hash(temp, 12);
    u.sessionVersion = crypto.randomUUID();
    u.mustChangePassword = true;
    await u.save();
    await RefreshToken.updateMany(
      { userId: u._id, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );
    await audit(
      req.user,
      "RESET_PASSWORD",
      u._id,
      null,
      { mustChangePassword: true },
      req.body.reason || "Password reset"
    );
    return ok(res, { temporaryPassword: temp }, "Password reset");
  }
);

r.get("/workers", authenticate, async (req: AuthedRequest, res) => {
  const q: any = { isDeleted: false };
  if (req.user.role === "FOREMAN") q.assignedForeman = req.user._id;
  if (req.user.role === "WORKER") q.userId = req.user._id;
  if (typeof req.query.search === "string" && req.query.search.trim()) {
    const pattern = literalSearch(req.query.search);
    q.$or = [{ name: pattern }, { workerId: pattern }, { mobile: pattern }];
  }
  const page = Math.max(
      Math.min(Math.floor(Number(req.query.page) || 1), 100000),
      1
    ),
    limit = Math.max(
      1,
      Math.min(Math.floor(Number(req.query.limit) || 20), 100)
    );
  const [items, total] = await Promise.all([
    WorkerProfile.find(q)
      .populate("assignedForeman", "name employeeId")
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    WorkerProfile.countDocuments(q),
  ]);
  return ok(res, items, "Workers retrieved", {
    page,
    limit,
    total,
    pages: Math.ceil(total / limit),
  });
});
r.post(
  "/workers",
  authenticate,
  authorize("ADMIN", "FOREMAN"),
  async (req: AuthedRequest, res) => {
    try {
      if (req.body?.role !== undefined && req.body.role !== "WORKER")
        return fail(
          res,
          403,
          "FORBIDDEN",
          "This endpoint creates Worker accounts only"
        );
      const {
        name,
        mobile,
        designation,
        address,
        notes,
        preferredLanguage,
        assignedForeman,
        joiningDate,
      } = req.body;
      if (
        typeof name !== "string" ||
        !name.trim() ||
        typeof mobile !== "string" ||
        !mobile.trim() ||
        typeof designation !== "string" ||
        !designation.trim()
      )
        return fail(
          res,
          400,
          "VALIDATION",
          "Name, mobile and designation are required"
        );
      const foremanId =
        req.user.role === "FOREMAN" ? req.user._id : assignedForeman ?? null;
      if (
        foremanId !== null &&
        !(await User.exists({ _id: foremanId, role: "FOREMAN", active: true }))
      )
        return fail(res, 400, "VALIDATION", "Select an active Foreman");
      const existing = await WorkerProfile.findOne({
        $or: [...(mobile ? [{ mobile }] : [])],
        isDeleted: false,
      });
      if (existing)
        return fail(
          res,
          409,
          "DUPLICATE",
          "A worker with this mobile number already exists"
        );
      const workerId = await generateWorkerId();
      const employeeId = `WRK-${workerId.slice(4)}`;
      const temp = crypto.randomBytes(12).toString("base64url");
      const passwordHash = await bcrypt.hash(temp, 12);
      const result = await atomic(async () => {
        const account = await User.create({
          employeeId,
          name,
          mobile,
          passwordHash,
          role: "WORKER",
          active: true,
          mustChangePassword: true,
          preferredLanguage: preferredLanguage || "en",
        });
        const worker = await WorkerProfile.create({
          workerId,
          name,
          mobile,
          designation,
          address,
          notes,
          preferredLanguage: preferredLanguage || "en",
          assignedForeman: foremanId,
          joiningDate: joiningDate ?? new Date(),
          createdBy: req.user._id,
          userId: account._id,
          accountStatus: "ACTIVE",
        });
        account.workerProfileId = worker._id as any;
        await account.save();
        await audit(
          req.user,
          "CREATE_WORKER",
          worker._id,
          null,
          worker.toObject(),
          "Worker account created"
        );
        return { worker, employeeId, temporaryPassword: temp };
      });
      return ok(res, result, "Worker created");
    } catch (e) {
      return duplicateKey(e, res);
    }
  }
);
r.put(
  "/workers/:id",
  authenticate,
  authorize("ADMIN", "FOREMAN"),
  async (req: AuthedRequest, res) => {
    const worker = await WorkerProfile.findById(req.params.id);
    if (!worker) return fail(res, 404, "NOT_FOUND", "Worker not found");
    if (
      req.user.role === "FOREMAN" &&
      String(worker.assignedForeman) !== String(req.user._id)
    )
      return fail(res, 403, "FORBIDDEN", "Worker is not assigned to you");
    if (req.body.assignedForeman !== undefined) {
      if (req.user.role !== "ADMIN")
        return fail(res, 403, "FORBIDDEN", "Only Admin can transfer workers");
      if (
        req.body.assignedForeman !== null &&
        !(await User.exists({
          _id: req.body.assignedForeman,
          role: "FOREMAN",
          active: true,
        }))
      )
        return fail(res, 400, "VALIDATION", "Select an active Foreman");
    }
    const previous = worker.toObject();
    const allowed = [
      "name",
      "mobile",
      "designation",
      "address",
      "notes",
      "preferredLanguage",
      "accountStatus",
      "assignedForeman",
      "joiningDate",
    ];
    for (const k of allowed)
      if (req.body[k] !== undefined) worker.set(k, req.body[k]);
    await worker.validate();
    await atomic(async () => {
      const account = await User.findById(worker.userId);
      if (account) {
        if (account.active && worker.accountStatus === "INACTIVE")
          account.sessionVersion = crypto.randomUUID();
        Object.assign(account, {
          name: worker.name,
          mobile: worker.mobile,
          preferredLanguage: worker.preferredLanguage,
          active: worker.accountStatus === "ACTIVE",
        });
        await account.save();
      }
      await worker.save();
      await audit(
        req.user,
        "UPDATE_WORKER",
        worker._id,
        previous,
        worker.toObject(),
        req.body.reason || "Worker profile updated"
      );
    });
    return ok(res, worker);
  }
);

r.post(
  "/transactions",
  authenticate,
  authorize("ADMIN", "FOREMAN"),
  async (req: AuthedRequest, res) => {
    try {
      const {
        workerId,
        amountMinor,
        currency,
        transactionType = "DIRECT_PAYMENT",
        category = "OTHER",
        paymentMethod = "CASH",
        paymentDate,
        description,
        referenceNumber,
      } = req.body;
      const idempotencyKey =
        req.get("Idempotency-Key") ?? req.body.idempotencyKey;
      if (
        !workerId ||
        !Number.isSafeInteger(amountMinor) ||
        amountMinor < 0 ||
        !transactionType ||
        !category ||
        !paymentMethod
      )
        return fail(
          res,
          400,
          "VALIDATION",
          "Valid transaction fields are required"
        );
      const worker = await WorkerProfile.findOne({
        _id: workerId,
        isDeleted: false,
      });
      if (!worker)
        return fail(res, 404, "WORKER_NOT_FOUND", "Worker not found");
      if (
        req.user.role === "FOREMAN" &&
        String(worker.assignedForeman) !== String(req.user._id)
      )
        return fail(res, 403, "FORBIDDEN", "Worker is not assigned to you");
      if (
        idempotencyKey !== undefined &&
        (typeof idempotencyKey !== "string" ||
          !idempotencyKey ||
          idempotencyKey.length > 120)
      )
        return fail(res, 400, "VALIDATION", "Invalid idempotency key");
      const scopedKey = idempotencyKey
        ? `${req.user._id}:${idempotencyKey}`
        : undefined;
      if (scopedKey) {
        const existing = await WorkerTransaction.findOne({
          createdBy: req.user._id,
          idempotencyKey: { $in: [scopedKey, idempotencyKey] },
          workerId,
        });
        if (existing)
          return ok(res, existing, "Existing transaction returned", {
            idempotent: true,
          });
      }
      const transaction = await atomic(async () => {
        const created = await WorkerTransaction.create({
          transactionId: await generateTransactionId(),
          workerId,
          amountMinor,
          currency: currency || (await currentCurrency()),
          transactionType,
          category,
          paymentMethod,
          paymentDate: paymentDate ? new Date(paymentDate) : new Date(),
          description,
          referenceNumber,
          createdBy: req.user._id,
          creatorRole: req.user.role,
          status: "ACTIVE",
          modificationHistory: [
            {
              at: new Date(),
              userId: req.user._id,
              action: "CREATE",
              reason: idempotencyKey
                ? `Idempotency:${idempotencyKey}`
                : "Created",
            },
          ],
          idempotencyKey: scopedKey,
        });
        await audit(
          req.user,
          "CREATE_TRANSACTION",
          created._id,
          null,
          created.toObject(),
          "Transaction created"
        );
        if (req.user.role === "FOREMAN" || req.user.role === "ADMIN") {
          await Notification.create({
            recipientId: worker.userId,
            title: "New financial record",
            body: `A ${transactionType.toLowerCase().replace("_", " ")} of ${
              amountMinor / 100
            } ${created.currency} was recorded`,
            type: "TRANSACTION_CREATED",
            relatedEntityType: "WORKER_TRANSACTION",
            relatedEntityId: created._id,
          });
        }
        return created;
      });
      return ok(res, transaction, "Transaction saved");
    } catch (e) {
      return duplicateKey(e, res);
    }
  }
);

r.get("/transactions", authenticate, async (req: AuthedRequest, res) => {
  const q: any = {
    isDeleted: req.user.role === "ADMIN" && req.query.status === "REMOVED",
  };
  if (req.user.role === "FOREMAN") {
    const workers = await WorkerProfile.find({
      assignedForeman: req.user._id,
    }).select("_id");
    q.workerId = { $in: workers.map((w) => w._id) };
  }
  if (req.user.role === "WORKER") {
    const worker = await WorkerProfile.findOne({ userId: req.user._id });
    if (!worker) return ok(res, []);
    q.workerId = worker._id;
  }
  if (typeof req.query.category === "string") q.category = req.query.category;
  if (typeof req.query.paymentMethod === "string")
    q.paymentMethod = req.query.paymentMethod;
  if (typeof req.query.type === "string") q.transactionType = req.query.type;
  if (typeof req.query.search === "string" && req.query.search.trim()) {
    const search = literalSearch(req.query.search);
    q.$or = [
      { transactionId: search },
      { description: search },
      { referenceNumber: search },
    ];
  }
  if (typeof req.query.worker === "string") {
    if (!mongoose.isObjectIdOrHexString(req.query.worker))
      return fail(res, 400, "VALIDATION", "Invalid worker");
    q.$and = [{ workerId: req.query.worker }];
  }
  if (typeof req.query.foreman === "string" && req.user.role !== "WORKER") {
    if (!mongoose.isObjectIdOrHexString(req.query.foreman))
      return fail(res, 400, "VALIDATION", "Invalid foreman");
    q.createdBy = req.query.foreman;
    q.creatorRole = "FOREMAN";
  }
  for (const [input, operator] of [
    ["minMinor", "$gte"],
    ["maxMinor", "$lte"],
  ] as const) {
    const value = req.query[input];
    if (value === undefined) continue;
    if (
      typeof value !== "string" ||
      !/^\d+$/.test(value) ||
      !Number.isSafeInteger(Number(value))
    )
      return fail(res, 400, "VALIDATION", "Invalid amount range");
    (q.amountMinor ??= {})[operator] = Number(value);
  }
  const dates = reportDates(req.query.startDate, req.query.endDate);
  if (dates) q.paymentDate = dates;
  const page = Math.max(
      Math.min(Math.floor(Number(req.query.page) || 1), 100000),
      1
    ),
    limit = Math.max(
      1,
      Math.min(Math.floor(Number(req.query.limit) || 20), 100)
    );
  const [items, total] = await Promise.all([
    WorkerTransaction.find(q)
      .select(
        req.user.role === "ADMIN"
          ? "-idempotencyKey"
          : "-idempotencyKey -modificationHistory"
      )
      .populate("workerId", "workerId name profilePhotoAttachmentId")
      .populate("createdBy", "name role employeeId")
      .sort({ paymentDate: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    WorkerTransaction.countDocuments(q),
  ]);
  return ok(res, items, "Transactions retrieved", {
    page,
    limit,
    total,
    pages: Math.ceil(total / limit),
  });
});
r.get("/transactions/:id", authenticate, async (req: AuthedRequest, res) => {
  const tx = await WorkerTransaction.findById(req.params.id)
    .select(
      req.user.role === "ADMIN"
        ? "-idempotencyKey"
        : "-idempotencyKey -modificationHistory"
    )
    .populate(
      "workerId",
      "workerId name profilePhotoAttachmentId userId assignedForeman"
    )
    .populate("createdBy", "name role employeeId");
  if (!tx || (tx.isDeleted && req.user.role !== "ADMIN"))
    return fail(res, 404, "NOT_FOUND", "Transaction not found");
  const worker = tx.workerId as any;
  if (
    (req.user.role === "FOREMAN" &&
      String(worker?.assignedForeman) !== String(req.user._id)) ||
    (req.user.role === "WORKER" &&
      String(worker?.userId) !== String(req.user._id))
  )
    return fail(res, 404, "NOT_FOUND", "Transaction not found");
  return ok(res, tx);
});
r.put(
  "/transactions/:id",
  authenticate,
  authorize("ADMIN", "FOREMAN"),
  async (req: AuthedRequest, res) => {
    const tx = await WorkerTransaction.findById(req.params.id);
    if (!tx || tx.isDeleted)
      return fail(res, 404, "NOT_FOUND", "Transaction not found");
    if (typeof req.body.reason !== "string" || !req.body.reason.trim())
      return fail(
        res,
        400,
        "REASON_REQUIRED",
        "A reason is required for modifications"
      );
    if (
      req.user.role === "FOREMAN" &&
      (String(tx.createdBy) !== String(req.user._id) ||
        !(await WorkerProfile.exists({
          _id: tx.workerId,
          assignedForeman: req.user._id,
        })))
    )
      return fail(
        res,
        403,
        "FORBIDDEN",
        "You may only modify your own transactions"
      );
    const previous = tx.toObject();
    for (const k of [
      "amountMinor",
      "currency",
      "transactionType",
      "category",
      "paymentMethod",
      "paymentDate",
      "description",
      "referenceNumber",
    ])
      if (req.body[k] !== undefined)
        tx.set(k, k === "paymentDate" ? new Date(req.body[k]) : req.body[k]);
    tx.modificationHistory.push({
      at: new Date(),
      userId: req.user._id,
      action: "EDIT",
      previousValues: Object.fromEntries(
        Object.entries(previous).filter(
          ([key]) => key !== "modificationHistory"
        )
      ),
      reason: req.body.reason,
    });
    await atomic(async () => {
      await tx.save();
      await audit(
        req.user,
        "EDIT_TRANSACTION",
        tx._id,
        previous,
        tx.toObject(),
        req.body.reason
      );
      const worker = await WorkerProfile.findById(tx.workerId);
      if (worker?.userId)
        await Notification.create({
          recipientId: worker.userId,
          title: "Transaction updated",
          body: `Transaction ${tx.transactionId} was updated`,
          type: "TRANSACTION_UPDATED",
          relatedEntityType: "WORKER_TRANSACTION",
          relatedEntityId: tx._id,
        });
    });
    return ok(res, tx, "Transaction updated");
  }
);
r.post(
  "/transactions/:id/remove",
  authenticate,
  authorize("ADMIN", "FOREMAN"),
  async (req: AuthedRequest, res) => {
    const tx = await WorkerTransaction.findById(req.params.id);
    if (!tx || tx.isDeleted)
      return fail(res, 404, "NOT_FOUND", "Transaction not found");
    if (typeof req.body.reason !== "string" || !req.body.reason.trim())
      return fail(res, 400, "REASON_REQUIRED", "Removal reason is required");
    if (
      req.user.role === "FOREMAN" &&
      (String(tx.createdBy) !== String(req.user._id) ||
        !(await WorkerProfile.exists({
          _id: tx.workerId,
          assignedForeman: req.user._id,
        })))
    )
      return fail(
        res,
        403,
        "FORBIDDEN",
        "You may only remove your own transactions"
      );
    const previous = tx.toObject();
    tx.isDeleted = true;
    tx.status = "REMOVED";
    tx.removalReason = req.body.reason;
    tx.modificationHistory.push({
      at: new Date(),
      userId: req.user._id,
      action: "REMOVE",
      reason: req.body.reason,
    });
    await atomic(async () => {
      await tx.save();
      await audit(
        req.user,
        "REMOVE_TRANSACTION",
        tx._id,
        previous,
        tx.toObject(),
        req.body.reason
      );
      const worker = await WorkerProfile.findById(tx.workerId);
      if (worker?.userId)
        await Notification.create({
          recipientId: worker.userId,
          title: "Transaction reversed",
          body: `Transaction ${tx.transactionId} was removed`,
          type: "TRANSACTION_REMOVED",
          relatedEntityType: "WORKER_TRANSACTION",
          relatedEntityId: tx._id,
        });
    });
    return ok(res, tx, "Transaction removed");
  }
);
r.post(
  "/transactions/:id/restore",
  authenticate,
  authorize("ADMIN"),
  async (req: AuthedRequest, res) => {
    const tx = await WorkerTransaction.findById(req.params.id);
    if (!tx || !tx.isDeleted)
      return fail(
        res,
        404,
        "NOT_FOUND",
        "Eligible removed transaction not found"
      );
    if (typeof req.body.reason !== "string" || !req.body.reason.trim())
      return fail(res, 400, "REASON_REQUIRED", "Restore reason is required");
    const previous = tx.toObject();
    tx.isDeleted = false;
    tx.status = "ACTIVE";
    tx.removalReason = undefined;
    tx.modificationHistory.push({
      at: new Date(),
      userId: req.user._id,
      action: "RESTORE",
      reason: req.body.reason,
    });
    await atomic(async () => {
      await tx.save();
      await audit(
        req.user,
        "RESTORE_TRANSACTION",
        tx._id,
        previous,
        tx.toObject(),
        req.body.reason
      );
    });
    return ok(res, tx, "Transaction restored");
  }
);

r.post(
  "/general-expenses",
  authenticate,
  authorize("ADMIN"),
  async (req: AuthedRequest, res) => {
    const b = req.body;
    if (!Number.isSafeInteger(b.amountMinor) || b.amountMinor < 0)
      return fail(res, 400, "VALIDATION", "Valid expense fields are required");
    const key = req.get("Idempotency-Key") ?? b.idempotencyKey;
    if (
      key !== undefined &&
      (typeof key !== "string" || !key || key.length > 120)
    )
      return fail(res, 400, "VALIDATION", "Invalid idempotency key");
    const idempotencyKey = key ? `${req.user._id}:${key}` : undefined;
    if (idempotencyKey) {
      const existing = await GeneralExpense.findOne({
        idempotencyKey,
        createdBy: req.user._id,
      });
      if (existing)
        return ok(res, existing, "Existing expense returned", {
          idempotent: true,
        });
    }
    const expense = await atomic(async () => {
      const created = await GeneralExpense.create({
        expenseId: await generateExpenseId(),
        idempotencyKey,
        title: b.title?.trim() || "General expense",
        category: b.category || "MISCELLANEOUS",
        amountMinor: b.amountMinor,
        currency: b.currency || (await currentCurrency()),
        expenseDate: b.expenseDate ? new Date(b.expenseDate) : new Date(),
        supplierName: b.supplierName,
        invoiceNumber: b.invoiceNumber,
        paymentMethod: b.paymentMethod || "CASH",
        description: b.description,
        createdBy: req.user._id,
      });
      await audit(
        req.user,
        "CREATE_GENERAL_EXPENSE",
        created._id,
        null,
        created.toObject(),
        "General expense created"
      );
      return created;
    });
    return ok(res, expense, "General expense created");
  }
);
r.get(
  "/general-expenses",
  authenticate,
  authorize("ADMIN", "FOREMAN"),
  async (req, res) => {
    const page = Math.max(
        Math.min(Math.floor(Number(req.query.page) || 1), 100000),
        1
      ),
      limit = Math.max(
        1,
        Math.min(Math.floor(Number(req.query.limit) || 20), 100)
      );
    const dates = reportDates(req.query.startDate, req.query.endDate);
    const filter = {
      isDeleted: false,
      ...(dates ? { expenseDate: dates } : {}),
      ...(typeof req.query.category === "string"
        ? { category: req.query.category }
        : {}),
      ...(typeof req.query.paymentMethod === "string"
        ? { paymentMethod: req.query.paymentMethod }
        : {}),
    };
    const [items, total] = await Promise.all([
      GeneralExpense.find(filter)
        .populate("createdBy", "name role")
        .sort({ expenseDate: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      GeneralExpense.countDocuments(filter),
    ]);
    return ok(res, items, "General expenses retrieved", {
      page,
      limit,
      total,
      pages: Math.ceil(total / limit),
    });
  }
);
r.put(
  "/general-expenses/:id",
  authenticate,
  authorize("ADMIN"),
  async (req: AuthedRequest, res) => {
    if (typeof req.body.reason !== "string" || !req.body.reason.trim())
      return fail(res, 400, "REASON_REQUIRED", "A reason is required");
    const expense = await GeneralExpense.findOne({
      _id: req.params.id,
      isDeleted: false,
    });
    if (!expense)
      return fail(res, 404, "NOT_FOUND", "General expense not found");
    const previous = expense.toObject();
    for (const key of [
      "title",
      "category",
      "amountMinor",
      "currency",
      "expenseDate",
      "supplierName",
      "invoiceNumber",
      "paymentMethod",
      "description",
    ])
      if (req.body[key] !== undefined)
        expense.set(
          key,
          key === "expenseDate" ? new Date(req.body[key]) : req.body[key]
        );
    await atomic(async () => {
      await expense.save();
      await audit(
        req.user,
        "EDIT_GENERAL_EXPENSE",
        expense._id,
        previous,
        expense.toObject(),
        req.body.reason
      );
    });
    return ok(res, expense, "General expense updated");
  }
);
r.post(
  "/general-expenses/:id/remove",
  authenticate,
  authorize("ADMIN"),
  async (req: AuthedRequest, res) => {
    if (typeof req.body.reason !== "string" || !req.body.reason.trim())
      return fail(res, 400, "REASON_REQUIRED", "Removal reason is required");
    const expense = await GeneralExpense.findOne({
      _id: req.params.id,
      isDeleted: false,
    });
    if (!expense)
      return fail(res, 404, "NOT_FOUND", "General expense not found");
    const previous = expense.toObject();
    expense.isDeleted = true;
    expense.removalReason = req.body.reason;
    await atomic(async () => {
      await expense.save();
      await audit(
        req.user,
        "REMOVE_GENERAL_EXPENSE",
        expense._id,
        previous,
        expense.toObject(),
        req.body.reason
      );
    });
    return ok(res, expense, "General expense removed");
  }
);
r.get("/categories", authenticate, async (req: AuthedRequest, res) => {
  const q =
    req.user.role === "WORKER"
      ? { type: "WORKER", active: true }
      : req.query.type
      ? { type: String(req.query.type), active: true }
      : req.user.role === "ADMIN" && req.query.includeInactive === "true"
      ? {}
      : { active: true };
  return ok(res, await ExpenseCategory.find(q).sort({ name: 1 }));
});
r.post(
  "/categories",
  authenticate,
  authorize("ADMIN"),
  async (req: AuthedRequest, res) => {
    if (
      !req.body.code ||
      !req.body.name ||
      !["WORKER", "GENERAL"].includes(req.body.type)
    )
      return fail(res, 400, "VALIDATION", "Code, name and type are required");
    try {
      const { code, name, type } = req.body;
      const c = await atomic(async () => {
        const category = await ExpenseCategory.create({ code, name, type });
        await audit(
          req.user,
          "CREATE_CATEGORY",
          category._id,
          null,
          category.toObject()
        );
        return category;
      });
      return ok(res, c, "Category created");
    } catch (e) {
      return duplicateKey(e, res);
    }
  }
);

r.put(
  "/categories/:id",
  authenticate,
  authorize("ADMIN"),
  async (req: AuthedRequest, res) => {
    const { name, active } = req.body ?? {};
    if (
      (name !== undefined && (typeof name !== "string" || !name.trim())) ||
      (active !== undefined && typeof active !== "boolean")
    ) {
      return fail(res, 400, "VALIDATION", "Invalid category fields");
    }
    const category = await ExpenseCategory.findById(req.params.id);
    if (!category) return fail(res, 404, "NOT_FOUND", "Category not found");
    const previous = category.toObject();
    if (name !== undefined) category.name = name.trim();
    if (active !== undefined) category.active = active;
    await atomic(async () => {
      await category.save();
      await audit(
        req.user,
        "UPDATE_CATEGORY",
        category._id,
        previous,
        category.toObject()
      );
    });
    return ok(res, category);
  }
);

async function dashboardPeriods() {
  const local = new Intl.DateTimeFormat("en-CA", {
    timeZone: env.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const month = dayBoundary(`${local.slice(0, 7)}-01`, false);
  const today = dayBoundary(local, false);
  const totals = (dateField: string) => ({
    $group: {
      _id: "$currency",
      month: { $sum: "$amountMinor" },
      today: {
        $sum: {
          $cond: [{ $gte: [`$${dateField}`, today] }, "$amountMinor", 0],
        },
      },
    },
  });
  const [worker, general] = await Promise.all([
    WorkerTransaction.aggregate([
      {
        $match: {
          isDeleted: false,
          transactionType: { $ne: "DEDUCTION" },
          paymentDate: { $gte: month, $lte: new Date() },
        },
      },
      totals("paymentDate"),
    ]),
    GeneralExpense.aggregate([
      {
        $match: {
          isDeleted: false,
          expenseDate: { $gte: month, $lte: new Date() },
        },
      },
      totals("expenseDate"),
    ]),
  ]);
  const results: Record<string, { month: number; today: number }> =
    Object.create(null);
  for (const row of [...worker, ...general]) {
    const total = (results[row._id] ??= { month: 0, today: 0 });
    total.month += row.month;
    total.today += row.today;
  }
  return results;
}

r.get("/dashboard", authenticate, async (req: AuthedRequest, res) => {
  const role = req.user.role;
  const workerScope = {
    isDeleted: false,
    ...(role === "WORKER"
      ? { userId: req.user._id }
      : role === "FOREMAN"
      ? { assignedForeman: req.user._id }
      : {}),
  };
  const workers = await WorkerProfile.find(workerScope)
    .populate("assignedForeman", "name employeeId")
    .lean();
  const recordScope =
    role === "ADMIN"
      ? {}
      : { workerId: { $in: workers.map((worker) => worker._id) } };
  const transactionScope = { isDeleted: false, ...recordScope };
  const [
    transactions,
    general,
    complaints,
    recent,
    foremen,
    periods,
    recentActivity,
    storage,
    recordedByMe,
    defaultCurrency,
  ] = await Promise.all([
    WorkerTransaction.aggregate([
      { $match: transactionScope },
      {
        $group: {
          _id: { currency: "$currency", type: "$transactionType" },
          amountMinor: { $sum: "$amountMinor" },
        },
      },
    ]),
    role === "WORKER"
      ? []
      : GeneralExpense.aggregate([
          { $match: { isDeleted: false } },
          {
            $group: {
              _id: "$currency",
              amountMinor: { $sum: "$amountMinor" },
            },
          },
        ]),
    Complaint.aggregate([
      { $match: recordScope },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    WorkerTransaction.find(transactionScope)
      .select(
        "transactionId amountMinor currency transactionType paymentDate description workerId"
      )
      .populate("workerId", "name workerId")
      .sort({ paymentDate: -1 })
      .limit(5)
      .lean(),
    role === "ADMIN"
      ? User.countDocuments({ role: "FOREMAN", active: true })
      : undefined,
    role === "ADMIN" ? dashboardPeriods() : undefined,
    role === "ADMIN"
      ? AuditLog.find({ action: { $in: ["CREATE_WORKER", "UPDATE_WORKER"] } })
          .select("action userName createdAt updatedValues.name")
          .sort({ createdAt: -1 })
          .limit(5)
          .lean()
      : undefined,
    role === "ADMIN"
      ? databaseBytes()
          .then((bytes) => {
            const usagePercent = (bytes * 100) / storageAllowance;
            return { usagePercent, level: storageLevel(usagePercent) };
          })
          .catch(() => undefined)
      : undefined,
    role === "FOREMAN"
      ? WorkerTransaction.aggregate([
          {
            $match: {
              ...transactionScope,
              createdBy: req.user._id,
              transactionType: "DIRECT_PAYMENT",
            },
          },
          {
            $group: { _id: "$currency", amountMinor: { $sum: "$amountMinor" } },
          },
        ])
      : undefined,
    currentCurrency(),
  ]);
  return ok(res, {
    ...(role === "WORKER"
      ? { worker: workers[0] }
      : {
          workers: workers.length,
          activeWorkers: workers.filter(
            (worker) => worker.accountStatus === "ACTIVE"
          ).length,
        }),
    foremen,
    transactions,
    general,
    complaints,
    recent,
    periods,
    recentActivity,
    storage,
    recordedByMe,
    defaultCurrency,
    timezone: env.timezone,
  });
});

r.get("/audit-logs", authenticate, authorize("ADMIN"), async (req, res) => {
  const page = Math.max(
      Math.min(Math.floor(Number(req.query.page) || 1), 100000),
      1
    ),
    limit = Math.min(Number(req.query.limit) || 100, 200);
  const [items, total] = await Promise.all([
    AuditLog.find()
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    AuditLog.countDocuments(),
  ]);
  return ok(res, items, "Audit logs retrieved", {
    page,
    limit,
    total,
    pages: Math.ceil(total / limit),
  });
});

r.get("/notifications", authenticate, async (req: AuthedRequest, res) => {
  const page = Math.max(
      Math.min(Math.floor(Number(req.query.page) || 1), 100000),
      1
    ),
    limit = 20;
  const [items, total, unread] = await Promise.all([
    Notification.find({ recipientId: req.user._id })
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    Notification.countDocuments({ recipientId: req.user._id }),
    Notification.countDocuments({ recipientId: req.user._id, read: false }),
  ]);
  return ok(res, items, "Notifications retrieved", {
    page,
    limit,
    total,
    unread,
  });
});
r.post(
  "/notifications/:id/read",
  authenticate,
  async (req: AuthedRequest, res) => {
    const n = await Notification.findOneAndUpdate(
      { _id: req.params.id, recipientId: req.user._id },
      { $set: { read: true } },
      { new: true }
    );
    if (!n) return fail(res, 404, "NOT_FOUND", "Notification not found");
    return ok(res, n);
  }
);
r.post(
  "/notifications/read-all",
  authenticate,
  async (req: AuthedRequest, res) => {
    await Notification.updateMany(
      { recipientId: req.user._id, read: false },
      { $set: { read: true } }
    );
    return ok(res, null, "All notifications marked read");
  }
);

function dayBoundary(value: string, end: boolean) {
  const base = new Date(`${value}T00:00:00.000Z`);
  if (
    !Number.isFinite(base.getTime()) ||
    base.toISOString().slice(0, 10) !== value
  )
    return new Date(NaN);
  const anchor = base.getTime() + (end ? 86_400_000 : 0);
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: env.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  let utc = anchor;
  for (let i = 0; i < 2; i++) {
    const parts = Object.fromEntries(
      formatter
        .formatToParts(new Date(utc))
        .map((part) => [part.type, part.value])
    );
    const local = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second)
    );
    utc += anchor - local;
  }
  return new Date(utc - (end ? 1 : 0));
}

function reportDates(start: unknown, end: unknown) {
  const dates: Record<string, Date> = {};
  for (const [key, value] of [
    ["$gte", start],
    ["$lte", end],
  ] as const) {
    if (value === undefined) continue;
    if (typeof value !== "string")
      throw Object.assign(new Error("Invalid dates"), { status: 400 });
    const date = /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? dayBoundary(value, key === "$lte")
      : new Date(value);
    if (Number.isNaN(date.valueOf()))
      throw Object.assign(new Error("Invalid dates"), { status: 400 });
    dates[key] = date;
  }
  if (dates.$gte && dates.$lte && dates.$gte > dates.$lte)
    throw Object.assign(new Error("Invalid date range"), { status: 400 });
  return Object.keys(dates).length ? dates : undefined;
}

r.get(
  "/reports/summary",
  authenticate,
  authorize("ADMIN", "FOREMAN"),
  async (req: AuthedRequest, res) => {
    const dates = reportDates(req.query.startDate, req.query.endDate);
    const match: any = {
      isDeleted: false,
      ...(dates ? { paymentDate: dates } : {}),
    };
    if (req.user.role === "FOREMAN") {
      const workers = await WorkerProfile.find({
        assignedForeman: req.user._id,
        isDeleted: false,
      }).select("_id");
      match.workerId = { $in: workers.map((worker) => worker._id) };
    }
    const [
      worker,
      general,
      byDay,
      activity,
      complaintCounts,
      byWorker,
      byForeman,
    ] = await Promise.all([
      WorkerTransaction.aggregate([
        { $match: match },
        {
          $group: {
            _id: {
              category: "$category",
              currency: "$currency",
              type: "$transactionType",
            },
            count: { $sum: 1 },
            amountMinor: { $sum: "$amountMinor" },
          },
        },
        { $sort: { amountMinor: -1 } },
      ]),
      GeneralExpense.aggregate([
        {
          $match: {
            isDeleted: false,
            ...(dates ? { expenseDate: dates } : {}),
          },
        },
        {
          $group: {
            _id: { category: "$category", currency: "$currency" },
            count: { $sum: 1 },
            amountMinor: { $sum: "$amountMinor" },
          },
        },
        { $sort: { amountMinor: -1 } },
      ]),
      GeneralExpense.aggregate([
        {
          $match: {
            isDeleted: false,
            ...(dates ? { expenseDate: dates } : {}),
          },
        },
        {
          $group: {
            _id: {
              date: {
                $dateToString: {
                  date: "$expenseDate",
                  format: "%Y-%m-%d",
                  timezone: env.timezone,
                },
              },
              currency: "$currency",
            },
            amountMinor: { $sum: "$amountMinor" },
          },
        },
        { $sort: { "_id.date": -1 } },
      ]),
      WorkerTransaction.aggregate([
        { $match: match },
        {
          $facet: Object.fromEntries(
            [
              ["daily", "day"],
              ["weekly", "week"],
              ["monthly", "month"],
            ].map(([label, unit]) => [
              label,
              [
                { $match: { transactionType: { $ne: "DEDUCTION" } } },
                {
                  $group: {
                    _id: {
                      currency: "$currency",
                      date: {
                        $dateTrunc: {
                          date: "$paymentDate",
                          unit,
                          timezone: env.timezone,
                        },
                      },
                    },
                    amountMinor: { $sum: "$amountMinor" },
                  },
                },
                { $sort: { "_id.date": -1 } },
                { $limit: 100 },
              ],
            ])
          ),
        },
      ]),
      Complaint.aggregate([
        {
          $match: {
            ...(match.workerId ? { workerId: match.workerId } : {}),
            ...(dates ? { createdAt: dates } : {}),
          },
        },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),

      WorkerTransaction.aggregate([
        { $match: { ...match, transactionType: "DIRECT_PAYMENT" } },
        {
          $group: {
            _id: { owner: "$workerId", currency: "$currency" },
            amountMinor: { $sum: "$amountMinor" },
          },
        },
        { $sort: { amountMinor: -1 } },
        { $limit: 100 },
        {
          $lookup: {
            from: WorkerProfile.collection.name,
            localField: "_id.owner",
            foreignField: "_id",
            as: "profile",
          },
        },
        { $project: { amountMinor: 1, label: { $first: "$profile.name" } } },
      ]),
      WorkerTransaction.aggregate([
        { $match: { ...match, creatorRole: "FOREMAN" } },
        {
          $group: {
            _id: { owner: "$createdBy", currency: "$currency" },
            count: { $sum: 1 },
            amountMinor: { $sum: "$amountMinor" },
          },
        },
        { $sort: { amountMinor: -1 } },
        { $limit: 100 },
        {
          $lookup: {
            from: User.collection.name,
            localField: "_id.owner",
            foreignField: "_id",
            as: "creator",
          },
        },
        {
          $project: {
            count: 1,
            amountMinor: 1,
            label: { $first: "$creator.name" },
          },
        },
      ]),
    ]);
    return ok(res, {
      worker,
      general,
      byDay,
      ...activity[0],
      complaintCounts,
      byWorker,
      byForeman,
    });
  }
);

function csvCell(value: unknown) {
  const text = String(value ?? "");
  return (
    '"' +
    (/^[\s]*[=+@-]|^[\t\r\n]/.test(text) ? "'" : "") +
    text.replace(/"/g, '""') +
    '"'
  );
}

r.get(
  "/reports/export",
  authenticate,
  authorize("ADMIN", "WORKER"),
  async (req: AuthedRequest, res) => {
    const dates = reportDates(req.query.startDate, req.query.endDate);
    const personal = req.user.role === "WORKER";
    const profile = personal
      ? await WorkerProfile.findOne({
          userId: req.user._id,
          isDeleted: false,
        }).select("_id")
      : null;
    if (personal && !profile)
      return fail(res, 404, "NOT_FOUND", "Worker profile not found");
    const worker = WorkerTransaction.find({
      isDeleted: false,
      ...(profile ? { workerId: profile._id } : {}),
      ...(dates ? { paymentDate: dates } : {}),
    })
      .sort({ paymentDate: -1 })
      .lean()
      .cursor();
    const general = personal
      ? null
      : GeneralExpense.find({
          isDeleted: false,
          ...(dates ? { expenseDate: dates } : {}),
        })
          .sort({ expenseDate: -1 })
          .lean()
          .cursor();
    async function write(row: unknown[]) {
      if (res.destroyed) throw new Error("Export client disconnected");
      if (!res.write(row.map(csvCell).join(",") + "\r\n"))
        await new Promise<void>((resolve) => {
          const done = () => {
            res.off("drain", done);
            res.off("close", done);
            resolve();
          };
          res.once("drain", done);
          res.once("close", done);
        });
    }
    res.set({
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="financial-records.csv"',
    });
    res.on("close", () => {
      void worker.close();
      void general?.close();
    });
    try {
      await write([
        "Record ID",
        "Type",
        "Worker reference",
        "Category",
        "Currency",
        "Amount (minor units)",
        "Date (UTC)",
        "Description",
      ]);
      for await (const row of worker)
        await write([
          row.transactionId,
          row.transactionType,
          row.workerId,
          row.category,
          row.currency,
          row.amountMinor,
          row.paymentDate instanceof Date
            ? row.paymentDate.toISOString()
            : row.paymentDate,
          row.description,
        ]);
      if (general)
        for await (const row of general)
          await write([
            row.expenseId,
            "GENERAL_EXPENSE",
            "",
            row.category,
            row.currency,
            row.amountMinor,
            row.expenseDate instanceof Date
              ? row.expenseDate.toISOString()
              : row.expenseDate,
            row.description,
          ]);
      res.end();
    } finally {
      await worker.close();
      await general?.close();
    }
  }
);

r.put(
  "/settings",
  authenticate,
  authorize("ADMIN"),
  async (req: AuthedRequest, res) => {
    const entries = Object.entries(req.body || {});
    if (
      !entries.length ||
      entries.some(([key]) => !/^[a-zA-Z][a-zA-Z0-9_-]{0,49}$/.test(key))
    )
      return fail(res, 400, "VALIDATION", "Invalid setting name");
    for (const [key, value] of entries) {
      if (
        key === "defaultCurrency" &&
        (typeof value !== "string" || !/^[A-Z]{3}$/.test(value))
      ) {
        return fail(
          res,
          400,
          "VALIDATION",
          "Use a three-letter uppercase currency code"
        );
      }
    }
    await atomic(async () => {
      for (const [key, value] of entries)
        await AppSetting.updateOne(
          { key },
          { $set: { value } },
          { upsert: true }
        );
      await audit(
        req.user,
        "UPDATE_SETTINGS",
        undefined,
        null,
        req.body,
        "Application settings updated"
      );
    });
    return ok(res, req.body);
  }
);
r.get(
  "/settings",
  authenticate,
  authorize("ADMIN"),
  async (req: AuthedRequest, res) => {
    const rows = await AppSetting.find().lean();
    const settings = {
      defaultCurrency: env.currency,
      ...Object.fromEntries(rows.map((x: any) => [x.key, x.value])),
    };
    return ok(res, settings);
  }
);
export default r;
