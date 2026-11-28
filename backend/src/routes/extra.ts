import { asyncRouter } from "../utils/router";
import { authenticate, authorize, AuthedRequest } from "../middleware/auth";
import {
  Complaint,
  ComplaintMessage,
  WorkerProfile,
  WorkerTransaction,
  Notification,
  User,
} from "../models/core";
import { ok, fail } from "../utils/response";
import { generateComplaintId } from "../utils/id";
const r = asyncRouter();

async function notifyStaff(complaint: any, type: string, title: string) {
  const worker = await WorkerProfile.findById(complaint.workerId).select(
    "assignedForeman"
  );
  const admins = await User.find({ role: "ADMIN", active: true }).select("_id");
  const recipients = admins.map((admin) => String(admin._id));
  if (worker?.assignedForeman) recipients.push(String(worker.assignedForeman));
  if (recipients.length)
    await Notification.insertMany(
      recipients.map((recipientId) => ({
        recipientId,
        title,
        body: `Complaint ${complaint.complaintId}`,
        type,
        relatedEntityType: "COMPLAINT",
        relatedEntityId: complaint._id,
      }))
    );
}

r.post(
  "/complaints",
  authenticate,
  authorize("WORKER"),
  async (req: AuthedRequest, res) => {
    const worker = await WorkerProfile.findOne({ userId: req.user._id });
    if (!worker)
      return fail(res, 404, "WORKER_NOT_FOUND", "Worker profile not found");
    const b = req.body;
    if (!b.title || !b.category || !b.description)
      return fail(
        res,
        400,
        "VALIDATION",
        "Title, category and description are required"
      );
    if (
      b.relatedTransactionId &&
      !(await WorkerTransaction.exists({
        _id: b.relatedTransactionId,
        workerId: worker._id,
        isDeleted: false,
      }))
    )
      return fail(res, 404, "NOT_FOUND", "Transaction not found");
    if (
      b.disputedAmountMinor !== undefined &&
      (!Number.isSafeInteger(b.disputedAmountMinor) ||
        b.disputedAmountMinor < 0)
    )
      return fail(res, 400, "VALIDATION", "Invalid disputed amount");
    const complaint = await Complaint.create({
      complaintId: await generateComplaintId(),
      workerId: worker._id,
      title: b.title,
      category: b.category,
      description: b.description,
      relatedTransactionId: b.relatedTransactionId,
      disputedAmountMinor: b.disputedAmountMinor,
      raisedBy: req.user._id,
      assignedTo: worker.assignedForeman,
      status: "OPEN",
    });
    await notifyStaff(
      complaint,
      "COMPLAINT_CREATED",
      "Worker complaint raised"
    );
    return ok(res, complaint, "Complaint submitted");
  }
);

r.get("/complaints", authenticate, async (req: AuthedRequest, res) => {
  const q: any = {};
  if (req.user.role === "WORKER") {
    const worker = await WorkerProfile.findOne({ userId: req.user._id });
    if (!worker) return ok(res, []);
    q.workerId = worker._id;
  }
  if (req.user.role === "FOREMAN") {
    const workers = await WorkerProfile.find({
      assignedForeman: req.user._id,
    }).select("_id");
    q.workerId = { $in: workers.map((w) => w._id) };
  }
  const page = Math.max(
      1,
      Math.min(Math.floor(Number(req.query.page) || 1), 100000)
    ),
    limit = Math.max(
      1,
      Math.min(Math.floor(Number(req.query.limit) || 20), 100)
    );
  const [items, total] = await Promise.all([
    Complaint.find(q)
      .populate("workerId", "workerId name")
      .populate("raisedBy", "name employeeId")
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    Complaint.countDocuments(q),
  ]);
  return ok(res, items, "Complaints retrieved", {
    page,
    limit,
    total,
    pages: Math.ceil(total / limit),
  });
});

async function canAccessComplaint(req: AuthedRequest, complaint: any) {
  if (req.user.role === "ADMIN") return true;
  if (req.user.role === "WORKER")
    return String(complaint.raisedBy) === String(req.user._id);
  if (req.user.role === "FOREMAN") {
    const worker = await WorkerProfile.findById(complaint.workerId);
    return !!worker && String(worker.assignedForeman) === String(req.user._id);
  }
  return false;
}

r.get("/complaints/:id", authenticate, async (req: AuthedRequest, res) => {
  const c = await Complaint.findById(req.params.id);
  if (!c || !(await canAccessComplaint(req, c)))
    return fail(res, 404, "NOT_FOUND", "Complaint not found");
  const messages = await ComplaintMessage.find({ complaintId: c._id }).sort({
    createdAt: 1,
  });
  return ok(res, { complaint: c, messages });
});
r.post(
  "/complaints/:id/messages",
  authenticate,
  authorize("ADMIN", "FOREMAN", "WORKER"),
  async (req: AuthedRequest, res) => {
    const c = await Complaint.findById(req.params.id);
    if (!c || !(await canAccessComplaint(req, c)))
      return fail(res, 404, "NOT_FOUND", "Complaint not found");
    if (["RESOLVED", "REJECTED"].includes(String(c.status)))
      return fail(
        res,
        409,
        "COMPLAINT_CLOSED",
        "Reopen the complaint before responding"
      );
    if (typeof req.body.message !== "string" || !req.body.message.trim())
      return fail(res, 400, "VALIDATION", "Message is required");
    const m = await ComplaintMessage.create({
      complaintId: c._id,
      senderId: req.user._id,
      senderName: req.user.name,
      senderRole: req.user.role,
      message: req.body.message,
    });
    if (req.user.role === "WORKER") {
      await notifyStaff(
        c,
        "COMPLAINT_RESPONSE",
        "Worker responded to complaint"
      );
      c.status = "UNDER_REVIEW";
    } else {
      await Notification.create({
        recipientId: c.raisedBy,
        title: "Complaint response",
        body: `A response was added to ${c.complaintId}`,
        type: "COMPLAINT_RESPONSE",
        relatedEntityType: "COMPLAINT",
        relatedEntityId: c._id,
      });
      c.status = "AWAITING_WORKER_RESPONSE";
    }
    await c.save();
    return ok(res, m, "Message sent");
  }
);
r.put(
  "/complaints/:id/status",
  authenticate,
  authorize("ADMIN", "FOREMAN"),
  async (req: AuthedRequest, res) => {
    const c = await Complaint.findById(req.params.id);
    if (!c || !(await canAccessComplaint(req, c)))
      return fail(res, 404, "NOT_FOUND", "Complaint not found");
    if (
      req.user.role === "FOREMAN" &&
      (["RESOLVED", "REJECTED"].includes(String(c.status)) ||
        !["UNDER_REVIEW", "AWAITING_WORKER_RESPONSE"].includes(req.body.status))
    )
      return fail(
        res,
        403,
        "FORBIDDEN",
        "Foreman cannot set this final status"
      );
    if (req.user.role === "WORKER")
      return fail(res, 403, "FORBIDDEN", "Workers cannot set complaint status");
    if (
      ![
        "OPEN",
        "UNDER_REVIEW",
        "AWAITING_WORKER_RESPONSE",
        "RESOLVED",
        "REJECTED",
        "REOPENED",
      ].includes(req.body.status)
    )
      return fail(res, 400, "VALIDATION", "Invalid complaint status");
    c.status = req.body.status;
    await c.save();
    const worker = await WorkerProfile.findById(c.workerId);
    if (worker?.userId)
      await Notification.create({
        recipientId: worker.userId,
        title: "Complaint status changed",
        body: `${c.complaintId} is now ${c.status}`,
        type: "COMPLAINT_STATUS",
        relatedEntityType: "COMPLAINT",
        relatedEntityId: c._id,
      });
    return ok(res, c, "Status updated");
  }
);
r.post(
  "/complaints/:id/reopen",
  authenticate,
  authorize("WORKER"),
  async (req: AuthedRequest, res) => {
    const c = await Complaint.findById(req.params.id);
    if (!c || !(await canAccessComplaint(req, c)))
      return fail(res, 404, "NOT_FOUND", "Complaint not found");
    if (!["RESOLVED", "REJECTED"].includes(String(c.status)))
      return fail(
        res,
        400,
        "INVALID_STATUS",
        "Only resolved or rejected complaints can be reopened"
      );
    c.status = "REOPENED";
    await c.save();
    await notifyStaff(c, "COMPLAINT_REOPENED", "Worker reopened a complaint");
    return ok(res, c, "Complaint reopened");
  }
);

export default r;
