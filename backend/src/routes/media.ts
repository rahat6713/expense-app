import rateLimit from "express-rate-limit";
import {
  databaseBytes,
  storageAllowance,
  storageLevel,
} from "../utils/storage";
import multer from "multer";
import mongoose from "mongoose";
import { createHash, randomUUID } from "crypto";
import { createReadStream } from "fs";
import { open, stat, unlink } from "fs/promises";
import { tmpdir } from "os";
import {
  checkVideo,
  createThumbnail,
  MediaInspectionError,
} from "../utils/media-inspection";
import { settingNumber } from "../utils/storage";
import { pipeline } from "stream/promises";
import { GridFSBucket, ObjectId } from "mongodb";
import { authenticateClientAccess, authorize, AuthedRequest } from "../middleware/auth";
import {
  MediaAttachment,
  Attendance,
  ClientPayment,
  WorkerProfile,
  WorkerTransaction,
  GeneralExpense,
  Complaint,
  ComplaintMessage,
} from "../models/core";
import { ok, fail } from "../utils/response";
import { asyncRouter } from "../utils/router";

const r = asyncRouter();
r.use(authenticateClientAccess);
const uploadRate = rateLimit({
  windowMs: 10 * 60_000,
  limit: 20,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: (req) => String((req as AuthedRequest).user._id),
});
const mb = 1024 * 1024;
function sizeLimit(variable: string, fallback: number) {
  const value = Number(process.env[variable]);
  return (Number.isFinite(value) && value > 0 ? value : fallback) * mb;
}
const limits = {
  IMAGE: sizeLimit("MAX_IMAGE_SIZE_MB", 1),
  VIDEO: sizeLimit("MAX_VIDEO_SIZE_MB", 5),
  DOCUMENT: sizeLimit("MAX_DOCUMENT_SIZE_MB", 2),
};
const maxSeconds = settingNumber("MAX_VIDEO_DURATION_SECONDS", 30);
const upload = multer({
  dest: tmpdir(),
  limits: {
    fileSize: Math.max(...Object.values(limits)),
    files: 1,
    fields: 3,
    fieldSize: 256,
  },
});
const attendanceUpload = multer({
  dest: tmpdir(),
  limits: { fileSize: limits.IMAGE, files: 1, fields: 3, fieldSize: 64 * 1024 },
});
const bucket = () =>
  new GridFSBucket(mongoose.connection.db!, {
    bucketName: process.env.GRIDFS_BUCKET_NAME || "media",
  });

const models = {
  ATTENDANCE: Attendance,
  CLIENT_PAYMENT: ClientPayment,
  WORKER_PROFILE: WorkerProfile,
  WORKER_TRANSACTION: WorkerTransaction,
  GENERAL_EXPENSE: GeneralExpense,
  COMPLAINT: Complaint,
  COMPLAINT_MESSAGE: ComplaintMessage,
};

async function entityAccess(
  user: AuthedRequest["user"],
  type: string,
  id: string,
  write: boolean
) {
  if (
    !Object.hasOwn(models, type) ||
    typeof id !== "string" ||
    !mongoose.isObjectIdOrHexString(id)
  )
    return null;
  const model: mongoose.Model<any> = models[
    type as keyof typeof models
  ] as mongoose.Model<any>;
  const entity = await model.findById(id).lean<{
    _id: mongoose.Types.ObjectId;
    isDeleted?: boolean;
    complaintId?: mongoose.Types.ObjectId;
    senderId?: mongoose.Types.ObjectId;
    workerId?: mongoose.Types.ObjectId;
    adminId?: mongoose.Types.ObjectId;
    createdBy?: mongoose.Types.ObjectId;
    profilePhotoAttachmentId?: mongoose.Types.ObjectId;
    attachments?: mongoose.Types.ObjectId[];
  }>();
  if (!entity || (entity.isDeleted && (user.role !== "ADMIN" || write)))
    return null;
  if (type === "CLIENT_PAYMENT") {
    const allowed = user.role === "CLIENT"
      ? String(entity.createdBy) === String(user._id)
      : user.role === "ADMIN" && !write && String(entity.adminId) === String(user._id);
    return allowed ? { model, entity, workerId: undefined } : null;
  }
  if (user.role === "CLIENT") return null;
  const complaint =
    type === "COMPLAINT_MESSAGE"
      ? await Complaint.findById(entity.complaintId).lean()
      : null;
  if (
    type === "COMPLAINT_MESSAGE" &&
    (!complaint || (write && String(entity.senderId) !== String(user._id)))
  )
    return null;
  const workerId =
    type === "WORKER_PROFILE"
      ? entity._id
      : complaint?.workerId ?? entity.workerId;
  if (user.role === "ADMIN") return { model, entity, workerId };
  if (type === "ATTENDANCE")
    return user.role === "WORKER" && !write
      ? { model, entity, workerId }
      : null;
  if (type === "GENERAL_EXPENSE")
    return user.role === "FOREMAN" && !write
      ? { model, entity, workerId }
      : null;
  const worker = workerId && (await WorkerProfile.findById(workerId).lean());
  if (!worker || worker.isDeleted) return null;
  if (user.role === "FOREMAN") {
    if (String(worker.assignedForeman) !== String(user._id)) return null;
    if (
      write &&
      type === "WORKER_TRANSACTION" &&
      String(entity.createdBy) !== String(user._id)
    )
      return null;
    if (write && type === "COMPLAINT") return null;
  } else {
    if (String(worker.userId) !== String(user._id)) return null;
    if (write && !["COMPLAINT", "COMPLAINT_MESSAGE"].includes(type))
      return null;
  }
  return { model, entity, workerId };
}

function mediaType(
  buffer: Buffer,
  mime: string
): keyof typeof limits | undefined {
  const head = buffer.subarray(0, 12);
  switch (mime) {
    case "image/jpeg":
      return head.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
        ? "IMAGE"
        : undefined;
    case "image/png":
      return head
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        ? "IMAGE"
        : undefined;
    case "image/webp":
      return head.toString("ascii", 0, 4) === "RIFF" &&
        head.toString("ascii", 8, 12) === "WEBP"
        ? "IMAGE"
        : undefined;
    case "application/pdf":
      return head.toString("ascii", 0, 5) === "%PDF-" ? "DOCUMENT" : undefined;
    case "video/mp4":
      return head.toString("ascii", 4, 8) === "ftyp" ? "VIDEO" : undefined;
    case "video/webm":
      return head.subarray(0, 4).equals(Buffer.from([26, 69, 223, 163]))
        ? "VIDEO"
        : undefined;
  }
}

r.get("/limits", (_req, res) =>
  ok(res, { bytes: limits, maxVideoSeconds: maxSeconds })
);

async function removeTemporaryFile(path: string) {
  try {
    await unlink(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

function validAttendanceDate(date: unknown): date is string {
  return (
    typeof date === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    new Date(`${date}T00:00:00Z`).toJSON()?.slice(0, 10) === date
  );
}

function attendanceSelection(value: unknown): string[] | null {
  if (value === undefined) return [];
  try {
    const ids: unknown = typeof value === "string" ? JSON.parse(value) : null;
    if (
      Array.isArray(ids) &&
      ids.every(
        (id) => typeof id === "string" && mongoose.isObjectIdOrHexString(id)
      )
    )
      return [...new Set(ids)];
  } catch {}
  return null;
}

async function attendanceRecords(date: string) {
  return Attendance.find({ date }).sort({ createdAt: -1, _id: -1 }).lean();
}

function attendanceRecord(records: Awaited<ReturnType<typeof attendanceRecords>>) {
  return records.find((record) => record.markedWorkerIds?.length) ?? records[0];
}

function handleUpload(attendance: boolean, edit = false) {
  return async (req: AuthedRequest, res: import("express").Response) => {
    const file = req.file;
    if (!file && !attendance)
      return fail(res, 400, "VALIDATION", "File is required");
    try {
      const { date } = req.body;
      if (attendance && !validAttendanceDate(date)) {
        return fail(res, 400, "VALIDATION", "Select a valid attendance date");
      }
      const records = attendance ? await attendanceRecords(date) : [];
      const record = attendanceRecord(records);
      if (edit && (!record || String(record._id) !== req.params.attendanceId))
        return fail(res, 409, "ATTENDANCE_CHANGED", "Reload attendance and try again");
      if (!edit && record)
        return fail(res, 409, "ATTENDANCE_EXISTS", "Attendance already exists. Edit the saved record.");
      const removed = edit ? attendanceSelection(req.body.removedPhotoIds) : [];
      const photoIds = new Set(records.flatMap((item) => item.attachments.map(String)));
      if (!removed || removed.some((id) => !photoIds.has(id)))
        return fail(res, 400, "VALIDATION", "Select valid attendance photos");

      const presentWorkerIds = attendance
        ? attendanceSelection(req.body.presentWorkerIds)
        : [];
      if (!presentWorkerIds)
        return fail(res, 400, "VALIDATION", "Select valid workers");
      const currentRoster = presentWorkerIds.length
        ? (await WorkerProfile.find({ isDeleted: false }).select("_id").lean())
            .map((worker) => String(worker._id))
        : [];
      const previousRoster = edit ? (record?.markedWorkerIds ?? []).map(String) : [];
      const roster = new Set([...currentRoster, ...previousRoster]);
      const markedWorkerIds = previousRoster.length
        ? [...new Set([...previousRoster, ...presentWorkerIds])]
        : currentRoster;
      if (presentWorkerIds.some((id) => !roster.has(id)))
        return fail(
          res,
          400,
          "VALIDATION",
          "A selected worker is no longer available"
        );
      async function saveAttendance(
        session: mongoose.ClientSession,
        attachmentId?: mongoose.Types.ObjectId
      ) {
        const fields = { presentWorkerIds, markedWorkerIds };
        if (edit && record) {
          await Attendance.updateOne(
            { _id: record._id },
            {
              $set: fields,
              ...(attachmentId && { $addToSet: { attachments: attachmentId } }),
            },
            { session }
          );
          if (removed?.length) {
            await MediaAttachment.updateMany(
              { _id: { $in: removed }, entityType: "ATTENDANCE", status: "ACTIVE" },
              { $set: { status: "DELETED" } },
              { session }
            );
          }
        } else {
          await Attendance.create(
            [{
              _id: entityId,
              date,
              dayKey: date,
              ...fields,
              createdBy: req.user._id,
              attachments: attachmentId ? [attachmentId] : [],
            }],
            { session }
          );
        }
      }

      const entityId = attendance
        ? String(record?._id ?? new ObjectId())
        : req.body.entityId;
      if (!file) {
        if (!edit && !presentWorkerIds.length)
          return fail(res, 400, "VALIDATION", "Select workers or add a photo");
        await mongoose.connection.transaction((session) => saveAttendance(session));
        return ok(res, { attendanceId: entityId });
      }
      const entityType = attendance ? "ATTENDANCE" : req.body.entityType;
      const target =
        attendance || entityType === "ATTENDANCE"
          ? null
          : await entityAccess(req.user, entityType, entityId, true);
      if (!attendance && !target)
        return fail(res, 404, "NOT_FOUND", "Upload target is unavailable");
      const signature = Buffer.alloc(12);
      const input = await open(file.path, "r");
      let bytesRead: number;
      try {
        ({ bytesRead } = await input.read(signature, 0, signature.length, 0));
      } finally {
        await input.close();
      }
      const type = mediaType(signature.subarray(0, bytesRead), file.mimetype);
      if (
        !type ||
        ((attendance || entityType === "WORKER_PROFILE" || entityType === "CLIENT_PAYMENT") && type !== "IMAGE")
      ) {
        return fail(
          res,
          400,
          "UNSUPPORTED_MEDIA",
          "Unsupported file type or invalid file signature"
        );
      }
      if (file.size > limits[type])
        return fail(
          res,
          413,
          "FILE_TOO_LARGE",
          "File exceeds the configured size limit"
        );

      const hash = createHash("sha256");
      for await (const chunk of createReadStream(file.path)) hash.update(chunk);
      const checksum = hash.digest("hex");
      const existing = attendance
        ? null
        : await MediaAttachment.findOne({
            entityType,
            entityId,
            checksum,
            uploadedBy: req.user._id,
            status: "ACTIVE",
          });
      if (
        existing &&
        (entityType !== "WORKER_PROFILE" ||
          String(target?.entity.profilePhotoAttachmentId) ===
            String(existing._id))
      ) {
        return ok(res, { attachmentId: existing._id }, "Upload complete");
      }

      const image =
        type === "IMAGE"
          ? await createThumbnail(file.path, file.mimetype)
          : undefined;
      const videoDuration =
        type === "VIDEO" ? await checkVideo(file.path, maxSeconds) : undefined;
      const thumbnailSize = image ? (await stat(image.thumbnail)).size : 0;
      if (
        storageLevel(
          (((await databaseBytes()) + file.size + thumbnailSize) * 100) /
            storageAllowance
        ) === "EMERGENCY"
      ) {
        return fail(
          res,
          507,
          "STORAGE_LIMIT",
          "Storage is nearly full. Save the record and contact an administrator about attachments."
        );
      }
      const fs = bucket();
      const id = new ObjectId();
      const generatedName = randomUUID();
      const thumbnailId = image ? new ObjectId() : undefined;
      const attachment = await MediaAttachment.create({
        gridFsFileId: id,
        originalName: file.originalname,
        generatedName,
        mimeType: file.mimetype,
        fileSize: file.size,
        mediaType: type,
        entityType,
        entityId,
        workerId: target?.workerId,
        uploadedBy: req.user._id,
        uploaderRole: req.user.role,
        checksum,
        status: "STAGED",
        thumbnailId,
        thumbnailSize,
        imageDimensions: image?.imageDimensions,
        videoDuration,
      });
      const profile = entityType === "WORKER_PROFILE";
      const match = {
        _id: entityId,
        ...(target && "isDeleted" in target.entity ? { isDeleted: false } : {}),
      };
      try {
        await pipeline(
          createReadStream(file.path),
          fs.openUploadStreamWithId(id, generatedName)
        );
        if (image && thumbnailId) {
          await pipeline(
            createReadStream(image.thumbnail),
            fs.openUploadStreamWithId(
              thumbnailId,
              `${generatedName}-thumbnail.jpg`
            )
          );
        }
        if (attendance) {
          await mongoose.connection.transaction(async (session) => {
            await saveAttendance(session, attachment._id);
            await MediaAttachment.updateOne(
              { _id: attachment._id },
              { $set: { status: "ACTIVE" } },
              { session }
            );
          });
          return ok(
            res,
            { attendanceId: entityId, attachmentId: attachment._id },
            "Attendance uploaded"
          );
        }
        if (!target) throw new Error("Upload target disappeared");
        const update = profile
          ? { $set: { profilePhotoAttachmentId: attachment._id } }
          : { $addToSet: { attachments: attachment._id } };
        if (!(await target.model.updateOne(match, update)).matchedCount)
          throw new Error("Upload target disappeared");
        attachment.status = "ACTIVE";
        await attachment.save();
        return ok(res, { attachmentId: attachment._id }, "Upload complete");
      } catch (error) {
        const reference = profile
          ? { profilePhotoAttachmentId: attachment._id }
          : { attachments: attachment._id };
        const rollback =
          profile && target?.entity.profilePhotoAttachmentId
            ? {
                $set: {
                  profilePhotoAttachmentId:
                    target.entity.profilePhotoAttachmentId,
                },
              }
            : profile
            ? { $unset: { profilePhotoAttachmentId: 1 } }
            : { $pull: { attachments: attachment._id } };
        await target?.model.updateOne(
          { _id: entityId, ...reference },
          rollback
        );
        await removeStoredFile(id);
        if (thumbnailId) await removeStoredFile(thumbnailId);
        await attachment.deleteOne();
        throw error;
      }
    } catch (error) {
      if (attendance && !edit && (error as { code?: number }).code === 11000)
        return fail(res, 409, "ATTENDANCE_EXISTS", "Attendance already exists. Edit the saved record.");
      if (error instanceof MediaInspectionError)
        return fail(
          res,
          error.status,
          "MEDIA_INSPECTION_FAILED",
          error.message
        );
      throw error;
    } finally {
      if (file) {
        await Promise.all([
          removeTemporaryFile(file.path),
          removeTemporaryFile(`${file.path}.thumbnail`),
        ]);
      }
    }
  };
}

r.post("/upload", uploadRate, upload.single("file"), handleUpload(false));
r.post(
  "/attendance",
  authorize("ADMIN"),
  uploadRate,
  attendanceUpload.single("file"),
  handleUpload(true)
);

r.put(
  "/attendance/:attendanceId",
  authorize("ADMIN"),
  uploadRate,
  attendanceUpload.single("file"),
  handleUpload(true, true)
);

r.get(
  "/attendance",
  authorize("ADMIN", "WORKER"),
  async (req: AuthedRequest, res) => {
    const { date } = req.query;
    if (!validAttendanceDate(date))
      return fail(res, 400, "VALIDATION", "Select a valid attendance date");
    const worker =
      req.user.role === "WORKER"
        ? await WorkerProfile.findOne({
            userId: req.user._id,
            isDeleted: false,
          })
            .select("_id name")
            .lean()
        : null;
    if (req.user.role === "WORKER" && !worker)
      return fail(res, 404, "NOT_FOUND", "Worker profile not found");
    const workerId = worker && String(worker._id);
    const records = await attendanceRecords(date);
    const record = attendanceRecord(records);
    const photos = [...new Set(records.flatMap((item) => item.attachments.map(String)))];
    const attachments = await MediaAttachment.find({
      _id: { $in: photos },
      status: "ACTIVE",
      entityType: "ATTENDANCE",
    })
      .select("_id")
      .lean();
    const active = new Set(attachments.map((item) => String(item._id)));
    const admin = req.user.role === "ADMIN";
    const presentIds = admin ? (record?.presentWorkerIds ?? []) : [];
    const presentWorkers = presentIds.length
      ? await WorkerProfile.find({ _id: { $in: presentIds } })
          .select("name workerId")
          .lean()
      : [];
    const workersById = new Map(
      presentWorkers.map((profile) => [String(profile._id), profile])
    );

    return ok(res, {
      workerName: worker?.name,
      entries: record ? [{
        id: record._id,
        photos: photos.filter((photo) => active.has(photo)),
        ...(admin && {
          markedCount: record.markedWorkerIds?.length ?? 0,
          presentWorkers: record.presentWorkerIds.map((id) => {
            const profile = workersById.get(String(id));
            return { id, name: profile?.name, workerId: profile?.workerId };
          }),
        }),
        status:
          workerId && record.markedWorkerIds?.some((id) => String(id) === workerId)
            ? record.presentWorkerIds.some((id) => String(id) === workerId)
              ? "Present"
              : "Absent"
            : "Not marked",
      }] : [],
    });
  }
);

r.get("/attendance/export", authorize("ADMIN"), async (req, res) => {
  const { from, to } = req.query;
  if (!validAttendanceDate(from) || !validAttendanceDate(to) || from > to)
    return fail(res, 400, "VALIDATION", "Select a valid attendance date range");

  const dayCount = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
  if (dayCount > 366)
    return fail(res, 400, "VALIDATION", "Select an attendance range of up to 366 days");

  const records = await Attendance.find({ date: { $gte: from, $lte: to } })
    .sort({ date: 1, createdAt: -1, _id: -1 })
    .lean();
  const days = new Map<string, typeof records>();
  for (const record of records) {
    if (typeof record.date !== "string") continue;
    let day = days.get(record.date);
    if (!day) days.set(record.date, day = []);
    day.push(record);
  }
  const profiles = await WorkerProfile.find({
    $or: [
      { isDeleted: false },
      { _id: { $in: records.flatMap(record => record.markedWorkerIds) } },
    ],
  }).select("name").sort({ name: 1, _id: 1 }).lean();

  const dates = Array.from({ length: dayCount }, (_, index) =>
    new Date(Date.parse(from) + index * 86_400_000).toISOString().slice(0, 10)
  );
  const statuses = dates.map(date => {
    const record = attendanceRecord(days.get(date) ?? []);
    return {
      marked: new Set(record?.markedWorkerIds.map(String)),
      present: new Set(record?.presentWorkerIds.map(String)),
    };
  });
  const rows = profiles.map(profile => {
    const id = String(profile._id);
    const marks = statuses.map(({marked, present}) =>
      !marked.has(id) ? "NM" : present.has(id) ? "P" : "A"
    );
    return [profile.name, ...marks, String(marks.filter(mark => mark === "P").length)];
  });
  return ok(res, { dates, rows });
});

async function removeStoredFile(id: ObjectId) {
  const db = mongoose.connection.db!;
  const bucketName = process.env.GRIDFS_BUCKET_NAME || "media";
  await db.collection(`${bucketName}.files`).deleteOne({ _id: id });
  await db.collection(`${bucketName}.chunks`).deleteMany({ files_id: id });
}

async function availableMedia(req: AuthedRequest) {
  const attachment = await MediaAttachment.findOne({
    _id: req.params.attachmentId,
    status: "ACTIVE",
  });
  if (!attachment || !attachment.entityId) return null;
  const target = await entityAccess(
    req.user,
    attachment.entityType,
    String(attachment.entityId),
    false
  );
  if (!target) return null;
  const refs =
    attachment.entityType === "WORKER_PROFILE"
      ? [target.entity.profilePhotoAttachmentId]
      : target.entity.attachments ?? [];
  return refs.some((ref: unknown) => String(ref) === String(attachment._id))
    ? attachment
    : null;
}

r.get("/:attachmentId/metadata", async (req: AuthedRequest, res) => {
  const attachment = await availableMedia(req);
  return attachment
    ? ok(res, attachment)
    : fail(res, 404, "NOT_FOUND", "Media not found");
});

r.get("/:attachmentId/thumbnail", async (req: AuthedRequest, res) => {
  const attachment = await availableMedia(req);
  if (!attachment?.thumbnailId)
    return fail(res, 404, "NOT_FOUND", "Thumbnail not found");
  const fs = bucket();
  const id = attachment.thumbnailId as unknown as ObjectId;
  const [file] = await fs.find({ _id: id }).limit(1).toArray();
  if (!file) return fail(res, 404, "NOT_FOUND", "Thumbnail not found");
  res.set({
    "Content-Type": "image/jpeg",
    "Content-Length": String(file.length),
    "Cache-Control": "private, no-store",
  });
  await pipeline(fs.openDownloadStream(id), res);
});

r.delete("/:attachmentId", async (req: AuthedRequest, res) => {
  const attachment = await availableMedia(req);
  if (!attachment || !attachment.entityId)
    return fail(res, 404, "NOT_FOUND", "Media not found");
  if (req.user.role === "WORKER" || attachment.entityType === "CLIENT_PAYMENT")
    return fail(res, 403, "FORBIDDEN", "Cannot remove this media");
  if (
    req.user.role !== "ADMIN" &&
    String(attachment.uploadedBy) !== String(req.user._id)
  ) {
    return fail(res, 403, "FORBIDDEN", "Cannot remove this media");
  }
  const target = await entityAccess(
    req.user,
    attachment.entityType,
    String(attachment.entityId),
    true
  );
  if (!target) return fail(res, 403, "FORBIDDEN", "Cannot remove this media");
  attachment.status = "DELETED";
  await attachment.save();
  return ok(res, null, "Media removed");
});

r.get("/:attachmentId", async (req: AuthedRequest, res) => {
  const attachment = await availableMedia(req);
  if (!attachment) return fail(res, 404, "NOT_FOUND", "Media not found");
  const id = attachment.gridFsFileId as unknown as ObjectId;
  const fs = bucket();
  const [file] = await fs.find({ _id: id }).limit(1).toArray();
  if (!file) return fail(res, 404, "NOT_FOUND", "Stored file not found");

  let start = 0;
  let end = file.length - 1;
  if (req.headers.range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (!match || (!match[1] && !match[2])) {
      return res
        .status(416)
        .set("Content-Range", `bytes */${file.length}`)
        .end();
    }
    start = match[1]
      ? Number(match[1])
      : Math.max(0, file.length - Number(match[2]));
    end = match[1] && match[2] ? Math.min(Number(match[2]), end) : end;
    if (!Number.isSafeInteger(start) || start > end) {
      return res
        .status(416)
        .set("Content-Range", `bytes */${file.length}`)
        .end();
    }
    res
      .status(206)
      .set("Content-Range", `bytes ${start}-${end}/${file.length}`);
  }
  res.set({
    "Content-Type": attachment.mimeType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store, no-transform",
    "Content-Length": String(end - start + 1),
  });
  await pipeline(fs.openDownloadStream(id, { start, end: end + 1 }), res);
});

export async function cleanupStagedMedia() {
  const old = new Date(Date.now() - 2 * 60 * 60_000);
  const pending = await MediaAttachment.find({
    status: { $in: ["STAGED", "ORPHANED"] },
    updatedAt: { $lt: old },
  }).limit(50);
  for (const item of pending) {
    const model = models[
      item.entityType as keyof typeof models
    ] as mongoose.Model<any>;
    const id = item.gridFsFileId;
    if (item.entityId && model) {
      const profile = item.entityType === "WORKER_PROFILE";
      await model.updateOne(
        {
          _id: item.entityId,
          ...(profile
            ? { profilePhotoAttachmentId: item._id }
            : { attachments: item._id }),
        },
        profile
          ? { $unset: { profilePhotoAttachmentId: 1 } }
          : { $pull: { attachments: item._id } }
      );
    }
    await removeStoredFile(id as unknown as ObjectId);
    if (item.thumbnailId)
      await removeStoredFile(item.thumbnailId as unknown as ObjectId);
    await item.deleteOne();
  }
}

export default r;
