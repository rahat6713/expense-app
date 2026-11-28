import { asyncRouter } from "../utils/router";
import { authenticate, authorize } from "../middleware/auth";
import { MediaAttachment } from "../models/core";
import {
  databaseBytes,
  storageAllowance,
  storageLevel,
  storageThresholds,
} from "../utils/storage";
import { ok } from "../utils/response";

const r = asyncRouter();
r.get("/", authenticate, authorize("ADMIN"), async (_req, res) => {
  const [bytes, groups] = await Promise.all([
    databaseBytes(),
    MediaAttachment.aggregate([
      { $match: { status: { $in: ["ACTIVE", "DELETED"] } } },
      {
        $group: {
          _id: "$mediaType",
          bytes: {
            $sum: { $add: ["$fileSize", { $ifNull: ["$thumbnailSize", 0] }] },
          },
          count: { $sum: 1 },
        },
      },
    ]),
  ]);
  const usagePercent = (bytes / storageAllowance) * 100;
  return ok(res, {
    databaseBytes: bytes,
    gridFsBytes: groups.reduce((sum, group) => sum + group.bytes, 0),
    imagesBytes: groups.find((group) => group._id === "IMAGE")?.bytes ?? 0,
    videoBytes: groups.find((group) => group._id === "VIDEO")?.bytes ?? 0,
    documentBytes: groups.find((group) => group._id === "DOCUMENT")?.bytes ?? 0,
    attachmentCount: groups.reduce((sum, group) => sum + group.count, 0),
    estimated: true,
    usagePercent,
    level: storageLevel(usagePercent),
    configuredAllowanceBytes: storageAllowance,
    warningPercentages: storageThresholds,
  });
});

export default r;
