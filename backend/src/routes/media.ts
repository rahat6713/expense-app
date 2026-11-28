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
import { authenticate, AuthedRequest } from "../middleware/auth";
import {
  MediaAttachment,
  WorkerProfile,
  WorkerTransaction,
  GeneralExpense,
  Complaint,
  ComplaintMessage,
} from "../models/core";
import { ok, fail } from "../utils/response";
import { asyncRouter } from "../utils/router";

const r = asyncRouter();
r.use(authenticate);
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
const bucket = () =>
  new GridFSBucket(mongoose.connection.db!, {
    bucketName: process.env.GRIDFS_BUCKET_NAME || "media",
  });

const models = {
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
  const entity = await model
    .findById(id)
    .lean<{
      _id: mongoose.Types.ObjectId;
      isDeleted?: boolean;
      complaintId?: mongoose.Types.ObjectId;
      senderId?: mongoose.Types.ObjectId;
      workerId?: mongoose.Types.ObjectId;
      createdBy?: mongoose.Types.ObjectId;
      profilePhotoAttachmentId?: mongoose.Types.ObjectId;
      attachments?: mongoose.Types.ObjectId[];
    }>();
  if (!entity || (entity.isDeleted && (user.role !== "ADMIN" || write)))
    return null;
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

r.post(
  "/upload",
  uploadRate,
  upload.single("file"),
  async (req: AuthedRequest, res) => {
    const file = req.file;
    if (!file) return fail(res, 400, "VALIDATION", "File is required");
    try {
      const { entityType, entityId } = req.body;
      const target = await entityAccess(req.user, entityType, entityId, true);
      if (!target)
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
      if (!type || (entityType === "WORKER_PROFILE" && type !== "IMAGE")) {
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
      const existing = await MediaAttachment.findOne({
        entityType,
        entityId,
        checksum,
        uploadedBy: req.user._id,
        status: "ACTIVE",
      });
      if (
        existing &&
        (entityType !== "WORKER_PROFILE" ||
          String(target.entity.profilePhotoAttachmentId) ===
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
        workerId: target.workerId,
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
        ...("isDeleted" in target.entity ? { isDeleted: false } : {}),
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
          profile && target.entity.profilePhotoAttachmentId
            ? {
                $set: {
                  profilePhotoAttachmentId:
                    target.entity.profilePhotoAttachmentId,
                },
              }
            : profile
            ? { $unset: { profilePhotoAttachmentId: 1 } }
            : { $pull: { attachments: attachment._id } };
        await target.model.updateOne({ _id: entityId, ...reference }, rollback);
        await removeStoredFile(id);
        if (thumbnailId) await removeStoredFile(thumbnailId);
        await attachment.deleteOne();
        throw error;
      }
    } catch (error) {
      if (error instanceof MediaInspectionError)
        return fail(
          res,
          error.status,
          "MEDIA_INSPECTION_FAILED",
          error.message
        );
      throw error;
    } finally {
      await Promise.all([
        removeTemporaryFile(file.path),
        removeTemporaryFile(`${file.path}.thumbnail`),
      ]);
    }
  }
);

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
  if (req.user.role === "WORKER")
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
