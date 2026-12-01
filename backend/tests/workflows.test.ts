import { readFileSync } from "fs";
import path from "path";
import bcrypt from "bcryptjs";
import { GridFSBucket, ObjectId } from "mongodb";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { cleanupStagedMedia } from "../src/routes/media";
import mongoose from "mongoose";
import request from "supertest";
import { app } from "../src/app";
import {
  User,
  AuditLog,
  WorkerTransaction,
  MediaAttachment,
  Attendance,
  ClientPayment,
  RefreshToken,
} from "../src/models/core";
import { env } from "../src/config/env";

const mongo = process.env.TEST_MONGODB_URI;
const integration = mongo ? describe : describe.skip;
const api = "/api/v1";
const password = "qa-first-password-123";
const newPassword = "qa-updated-password-456";

integration("role-based financial and GridFS workflows", () => {
  beforeAll(async () => {
    await mongoose.connect(mongo!, {
      dbName: `worker_expense_test_${process.pid}_${Date.now()}`,
      serverSelectionTimeoutMS: 5000,
    });
    await Promise.all([
      User.init(),
      WorkerTransaction.init(),
      AuditLog.init(),
      RefreshToken.init(),
      MediaAttachment.init(),
      Attendance.init(),
      ClientPayment.init(),
    ]);
    await User.create({
      employeeId: "QAADMIN",
      name: "QA Admin",
      role: "ADMIN",
      active: true,
      mustChangePassword: true,
      passwordHash: await bcrypt.hash(password, 4),
    });
  }, 20_000);

  afterAll(async () => {
    if (mongoose.connection.name?.startsWith("worker_expense_test_"))
      await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  async function signIn(identifier: string, secret: string) {
    const login = await request(app)
      .post(`${api}/auth/login`)
      .send({ identifier, password: secret })
      .expect(200);
    const session = login.body.data;
    await request(app)
      .get(`${api}/dashboard`)
      .auth(session.accessToken, { type: "bearer" })
      .expect(403);
    const changed = await request(app)
      .post(`${api}/auth/change-password`)
      .auth(session.accessToken, { type: "bearer" })
      .send({ currentPassword: secret, newPassword })
      .expect(200);
    return changed.body.data;
  }

  it("enforces account rules, idempotency, financial scope, authorized media and complaint history", async () => {
    const admin = await signIn("QAADMIN", password);
    const rotated = await request(app)
      .post(`${api}/auth/refresh`)
      .send({ refreshToken: admin.refreshToken })
      .expect(200);
    await request(app)
      .post(`${api}/auth/refresh`)
      .send({ refreshToken: admin.refreshToken })
      .expect(401);
    const adminAuth = {
      Authorization: `Bearer ${rotated.body.data.accessToken}`,
    };

    const unassigned = await request(app)
      .post(`${api}/workers`)
      .set(adminAuth)
      .send({
        name: "Unassigned Worker",
        mobile: "+971555000099",
        designation: "Mason",
        preferredLanguage: "zh",
      })
      .expect(200);
    expect(unassigned.body.data.worker.assignedForeman).toBeNull();
    const unassignedId = unassigned.body.data.worker._id;

    const foremanRecord = await request(app)
      .post(`${api}/foremen`)
      .set(adminAuth)
      .send({ name: "Site Foreman", mobile: "+971555000001" })
      .expect(200);
    const foreman = await signIn(
      foremanRecord.body.data.employeeId,
      foremanRecord.body.data.temporaryPassword
    );
    const foremanAuth = { Authorization: `Bearer ${foreman.accessToken}` };

    await request(app)
      .put(`${api}/workers/${unassignedId}`)
      .set(adminAuth)
      .send({ assignedForeman: foreman.user.id })
      .expect(200);
    const cleared = await request(app)
      .put(`${api}/workers/${unassignedId}`)
      .set(adminAuth)
      .send({ assignedForeman: null })
      .expect(200);
    expect(cleared.body.data.assignedForeman).toBeNull();
    await request(app)
      .put(`${api}/workers/${unassignedId}`)
      .set(foremanAuth)
      .send({ designation: "Painter" })
      .expect(403);

    const staffFields = {
      name: "New Admin",
      mobile: "+971555000088",
      role: "ADMIN",
    };
    await request(app)
      .post(`${api}/users`)
      .set(foremanAuth)
      .send(staffFields)
      .expect(403);
    await request(app)
      .post(`${api}/workers`)
      .set(foremanAuth)
      .send({ ...staffFields, designation: "Mason" })
      .expect(403);
    const newAdmin = await request(app)
      .post(`${api}/users`)
      .set(adminAuth)
      .send(staffFields)
      .expect(200);
    expect(newAdmin.body.data.role).toBe("ADMIN");
    const newStaffForeman = await request(app)
      .post(`${api}/users`)
      .set(adminAuth)
      .send({ name: "New Foreman", mobile: "+971555000089", role: "FOREMAN" })
      .expect(200);
    expect(newStaffForeman.body.data.role).toBe("FOREMAN");

    const workerRecord = await request(app)
      .post(`${api}/workers`)
      .set(foremanAuth)
      .send({
        name: "First Worker",
        mobile: "+971555000002",
        designation: "Mason",
      })
      .expect(200);
    const worker = await signIn(
      workerRecord.body.data.employeeId,
      workerRecord.body.data.temporaryPassword
    );
    const workerAuth = { Authorization: `Bearer ${worker.accessToken}` };
    const profile = workerRecord.body.data.worker;
    const otherRecord = await request(app)
      .post(`${api}/workers`)
      .set(foremanAuth)
      .send({
        name: "Second Worker",
        mobile: "+971555000003",
        designation: "Painter",
      })
      .expect(200);
    const second = otherRecord.body.data.worker;

    await request(app)
      .post(`${api}/users/${second.userId}/reset-password`)
      .set(foremanAuth)
      .expect(403);
    await request(app)
      .get(`${api}/general-expenses`)
      .set(workerAuth)
      .expect(403);
    await request(app).get(`${api}/audit-logs`).set(foremanAuth).expect(403);

    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAMAAAADCAIAAADZSiLoAAAAF0lEQVR4nGMUS5nGwMDAwMDAxAADCBYAHbgBFv3RtwoAAAAASUVORK5CYII=",
      "base64"
    );
    const upload = (
      auth: Record<string, string>,
      type: string,
      id: string,
      data = png,
      mime = "image/png"
    ) =>
      request(app)
        .post(`${api}/media/upload`)
        .set(auth)
        .field("entityType", type)
        .field("entityId", id)
        .field("workerId", String(profile._id))
        .attach("file", data, { filename: "proof", contentType: mime });

    const photo = await upload(
      foremanAuth,
      "WORKER_PROFILE",
      profile._id
    ).expect(200);
    await upload(workerAuth, "WORKER_PROFILE", profile._id).expect(404);
    await request(app)
      .get(`${api}/media/${photo.body.data.attachmentId}`)
      .set(workerAuth)
      .expect(200);
    await request(app)
      .get(`${api}/media/${photo.body.data.attachmentId}/thumbnail`)
      .set(workerAuth)
      .expect("Content-Type", "image/jpeg")
      .expect(200);
    const otherPhoto = await upload(
      foremanAuth,
      "WORKER_PROFILE",
      second._id
    ).expect(200);
    await request(app)
      .get(`${api}/media/${otherPhoto.body.data.attachmentId}`)
      .set(workerAuth)
      .expect(404);

    const fields = {
      workerId: profile._id,
      amountMinor: 50125,
      paymentDate: new Date().toISOString(),
      idempotencyKey: "first-payment",
    };
    const first = await request(app)
      .post(`${api}/transactions`)
      .set(adminAuth)
      .send(fields)
      .expect(200);
    expect(first.body.data).toMatchObject({
      transactionType: "DIRECT_PAYMENT",
      category: "OTHER",
      paymentMethod: "CASH",
      currency: "AED",
      attachments: [],
    });
    const id = first.body.data._id;
    const repeated = await request(app)
      .post(`${api}/transactions`)
      .set(adminAuth)
      .send(fields)
      .expect(200);
    expect(repeated.body.data._id).toBe(id);
    expect(
      await AuditLog.countDocuments({
        affectedRecordId: id,
        action: "CREATE_TRANSACTION",
      })
    ).toBe(1);
    await request(app)
      .put(`${api}/transactions/${id}`)
      .set(foremanAuth)
      .send({ amountMinor: 1, reason: "Denied" })
      .expect(403);
    await upload(foremanAuth, "WORKER_TRANSACTION", id).expect(404);
    await upload(
      adminAuth,
      "WORKER_TRANSACTION",
      id,
      Buffer.from("invalid")
    ).expect(400);
    const proof = await upload(adminAuth, "WORKER_TRANSACTION", id).expect(200);
    const mediaPath = `${api}/media/${proof.body.data.attachmentId}`;
    await request(app).get(mediaPath).expect(401);
    const partial = await request(app)
      .get(mediaPath)
      .set(workerAuth)
      .set("Range", "bytes=-4")
      .expect(206);
    expect(partial.body).toEqual(png.subarray(-4));
    await request(app)
      .get(mediaPath)
      .set(workerAuth)
      .set("Range", "bytes=200000-")
      .expect(416);
    const videoBytes = readFileSync(
      path.join(__dirname, "fixtures/one-second.webm")
    );
    const video = await upload(
      adminAuth,
      "WORKER_TRANSACTION",
      id,
      videoBytes,
      "video/webm"
    ).expect(200);
    const videoPath = `${api}/media/${video.body.data.attachmentId}`;
    const videoMetadata = await request(app)
      .get(`${videoPath}/metadata`)
      .set(workerAuth)
      .expect(200);
    expect(videoMetadata.body.data.videoDuration).toBeCloseTo(1, 1);
    await request(app)
      .get(videoPath)
      .set(workerAuth)
      .set("Range", "bytes=20-29")
      .expect(206)
      .expect("Content-Range", `bytes 20-29/${videoBytes.length}`);
    const pdf = await upload(
      adminAuth,
      "WORKER_TRANSACTION",
      id,
      Buffer.from("%PDF-1.4\n1 0 obj <</Type /Catalog>> endobj\n%%EOF"),
      "application/pdf"
    ).expect(200);
    await request(app)
      .get(`${api}/media/${pdf.body.data.attachmentId}`)
      .set(workerAuth)
      .expect("Content-Type", "application/pdf")
      .expect(200);
    await upload(
      adminAuth,
      "WORKER_TRANSACTION",
      id,
      Buffer.concat([png, Buffer.alloc(1024 * 1024)])
    ).expect(413);
    expect(
      await mongoose.connection
        .db!.collection(`${env.gridfsBucket}.files`)
        .countDocuments()
    ).toBe(8);

    const attendanceUpload = (
      auth: Record<string, string>,
      date: string,
      present: string[] = []
    ) =>
      request(app)
        .post(`${api}/media/attendance`)
        .set(auth)
        .field("date", date)
        .field("presentWorkerIds", JSON.stringify(present))
        .attach("file", png, {
          filename: "attendance.png",
          contentType: "image/png",
        });
    const attendanceDate = "2026-11-28";
    await attendanceUpload(workerAuth, attendanceDate).expect(403);
    await attendanceUpload(foremanAuth, attendanceDate).expect(403);
    await attendanceUpload(adminAuth, "2026-02-30").expect(400);
    const attendance = await attendanceUpload(adminAuth, attendanceDate, [
      profile._id,
    ]).expect(200);
    await attendanceUpload(adminAuth, attendanceDate, [second._id]).expect(409);
    const attendancePath = `${api}/media/${attendance.body.data.attachmentId}`;
    await request(app).get(attendancePath).set(foremanAuth).expect(404);
    await request(app)
      .get(attendancePath)
      .set(workerAuth)
      .expect("Content-Type", "image/png")
      .expect(200);
    // A pre-existing photo-only duplicate should remain visible in the day.
    const legacyId = new mongoose.Types.ObjectId();
    await Attendance.create({
      _id: legacyId,
      date: attendanceDate,
      createdBy: (await Attendance.findById(attendance.body.data.attendanceId))!.createdBy,
      attachments: [attendance.body.data.attachmentId],
    });
    await Attendance.updateOne(
      { _id: attendance.body.data.attendanceId },
      { $set: { attachments: [] } }
    );
    await MediaAttachment.updateOne(
      { _id: attendance.body.data.attachmentId },
      { $set: { entityId: legacyId } }
    );
    const editAttendance = (auth: Record<string, string>, present: string[]) =>
      request(app)
        .put(`${api}/media/attendance/${attendance.body.data.attendanceId}`)
        .set(auth)
        .field("date", attendanceDate)
        .field("presentWorkerIds", JSON.stringify(present));
    const getWorkerDay = () => request(app)
      .get(`${api}/media/attendance`)
      .set(workerAuth)
      .query({ date: attendanceDate })
      .expect(200);
    const dateView = await getWorkerDay();
    expect(dateView.body.data.workerName).toBe(profile.name);
    expect(dateView.body.data.entries).toEqual([{
      id: attendance.body.data.attendanceId,
      photos: [attendance.body.data.attachmentId],
      status: "Present",
    }]);
    await editAttendance(workerAuth, []).expect(403);
    const addedPhoto = await editAttendance(adminAuth, [second._id])
      .attach("file", png, { filename: "new.png", contentType: "image/png" })
      .expect(200);
    const changedDay = await getWorkerDay();
    expect(changedDay.body.data.entries[0].photos).toEqual(
      expect.arrayContaining([attendance.body.data.attachmentId, addedPhoto.body.data.attachmentId])
    );
    expect(changedDay.body.data.entries[0].status).toBe("Absent");
    await editAttendance(adminAuth, [])
      .field("removedPhotoIds", JSON.stringify([attendance.body.data.attachmentId]))
      .expect(200);
    expect((await getWorkerDay()).body.data.entries).toEqual([{
      id: attendance.body.data.attendanceId,
      photos: [addedPhoto.body.data.attachmentId],
      status: "Absent",
    }]);
    await request(app).get(attendancePath).set(workerAuth).expect(404);
    const emptyDate = await request(app)
      .get(`${api}/media/attendance`)
      .set(workerAuth)
      .query({ date: "2026-11-27" })
      .expect(200);
    expect(emptyDate.body.data.entries).toEqual([]);
    const saveWithoutPhoto = (present: string[]) =>
      request(app)
        .post(`${api}/media/attendance`)
        .set(adminAuth)
        .field("date", "2026-11-27")
        .field("presentWorkerIds", JSON.stringify(present));
    await saveWithoutPhoto([]).expect(400);
    const competingSaves = await Promise.all([
      saveWithoutPhoto([profile._id]),
      saveWithoutPhoto([profile._id]),
    ]);
    expect(competingSaves.map((response) => response.status).sort()).toEqual([200, 409]);
    const markedWithoutPhoto = await request(app)
      .get(`${api}/media/attendance`)
      .set(workerAuth)
      .query({ date: "2026-11-27" })
      .expect(200);
    expect(markedWithoutPhoto.body.data.entries).toEqual([
      { id: expect.any(String), photos: [], status: "Present" },
    ]);


    await attendanceUpload(adminAuth, "2026-11-29").expect(200);
    const exportAttendance = (auth: Record<string, string>) => request(app)
      .get(`${api}/media/attendance/export`).set(auth)
      .query({ from: "2026-11-27", to: "2026-11-29" });
    await exportAttendance(workerAuth).expect(403);
    const report = await exportAttendance(adminAuth).expect(200);
    expect(report.body.data.dates).toEqual(["2026-11-27", "2026-11-28", "2026-11-29"]);
    expect(report.body.data.rows).toEqual(expect.arrayContaining([
      [profile.name, "P", "A", "NM", "1"],
    ]));
    const adminDay = await request(app)
      .get(`${api}/media/attendance`)
      .set(adminAuth)
      .query({ date: "2026-11-27" })
      .expect(200);
    expect(adminDay.body.data.entries).toEqual([
      expect.objectContaining({
        photos: [],
        markedCount: expect.any(Number),
        presentWorkers: [
          { id: profile._id, name: profile.name, workerId: profile.workerId },
        ],
      }),
    ]);
    expect(adminDay.body.data.entries[0].markedCount).toBeGreaterThanOrEqual(2);

    const clientRecord = await request(app)
      .post(`${api}/users`).set(adminAuth)
      .send({ role: "CLIENT", name: "QA Client", mobile: "+971555000091" })
      .expect(200);
    const client = await signIn(
      clientRecord.body.data.employeeId,
      clientRecord.body.data.temporaryPassword
    );
    const clientAuth = { Authorization: `Bearer ${client.accessToken}` };
    const otherAdmin = await signIn(
      newAdmin.body.data.employeeId,
      newAdmin.body.data.temporaryPassword
    );
    const otherAdminAuth = { Authorization: `Bearer ${otherAdmin.accessToken}` };
    for (const endpoint of ["dashboard", "workers", "transactions", "notifications"]) {
      await request(app).get(`${api}/${endpoint}`).set(clientAuth).expect(403);
    }
    const adminChoices = await request(app)
      .get(`${api}/client-payments/admins`).set(clientAuth).expect(200);
    expect(adminChoices.body.data.admins).toEqual(expect.arrayContaining([
      expect.objectContaining({ _id: admin.user.id }),
    ]));
    const handover = {
      adminId: admin.user.id, amountMinor: 2000,
      paymentDate: "2026-11-28T14:25:00.000Z", requestId: "qa-client-handover",
    };
    const submitHandover = () => request(app)
      .post(`${api}/client-payments`).set(clientAuth).send(handover).expect(200);
    const payment = (await submitHandover()).body.data;
    expect((await submitHandover()).body.data._id).toBe(payment._id);
    await request(app).post(`${api}/client-payments`).set(clientAuth)
      .send({ ...handover, requestId: "invalid-recipient", adminId: foreman.user.id })
      .expect(400);
    const photoProof = await request(app)
      .post(`${api}/media/upload`).set(clientAuth)
      .field("entityType", "CLIENT_PAYMENT").field("entityId", payment._id)
      .attach("file", png, { filename: "proof.png", contentType: "image/png" })
      .expect(200);
    const proofId = photoProof.body.data.attachmentId;
    for (const auth of [adminAuth, clientAuth]) {
      const history = await request(app).get(`${api}/client-payments`).set(auth).expect(200);
      expect(history.body.data).toHaveLength(1);
      expect(history.body.data[0]).toEqual(expect.objectContaining({
        amountMinor: handover.amountMinor, paymentDate: handover.paymentDate,
        attachments: [proofId],
      }));
      await request(app).get(`${api}/media/${proofId}`).set(auth).expect(200);
    }
    expect((await request(app).get(`${api}/client-payments`)
      .set(otherAdminAuth).expect(200)).body.data).toEqual([]);
    const clientMonth = (month: string) => request(app)
      .get(`${api}/client-payments`).set(clientAuth)
      .query({ startDate: `2026-${month}-01T00:00:00Z`, endDate: `2026-${month}-30T23:59:59Z` })
      .expect(200);
    expect((await clientMonth("11")).body.data).toHaveLength(1);
    expect((await clientMonth("10")).body.data).toEqual([]);
    const clientChoices = await request(app)
      .get(`${api}/client-payments/clients`).set(adminAuth).expect(200);
    expect(clientChoices.body.data.map((account: { _id: string }) => account._id))
      .toEqual([client.user.id]);
    const filteredClientHistory = (id: string) => request(app)
      .get(`${api}/client-payments`).set(adminAuth).query({ client: id }).expect(200);
    expect((await filteredClientHistory(client.user.id)).body.data).toHaveLength(1);
    expect((await filteredClientHistory(otherAdmin.user.id)).body.data).toEqual([]);
    await request(app).get(`${api}/client-payments`).set(workerAuth).expect(403);
    await request(app).get(`${api}/media/${proofId}`).set(otherAdminAuth).expect(404);
    await request(app).get(`${api}/media/${proofId}`).set(workerAuth).expect(404);

    const otherTransaction = await request(app)
      .post(`${api}/transactions`)
      .set(foremanAuth)
      .send({ ...fields, workerId: second._id })
      .expect(200);
    await request(app)
      .get(`${api}/transactions/${otherTransaction.body.data._id}`)
      .set(workerAuth)
      .expect(404);
    await request(app)
      .post(`${api}/complaints`)
      .set(workerAuth)
      .send({
        title: "Wrong worker",
        description: "Test",
        category: "OTHER",
        relatedTransactionId: otherTransaction.body.data._id,
      })
      .expect(404);

    const complaint = await request(app)
      .post(`${api}/complaints`)
      .set(workerAuth)
      .send({
        title: "Clarification",
        description: "Please review",
        category: "SALARY_ISSUE",
        relatedTransactionId: id,
      })
      .expect(200);
    const complaintPath = `${api}/complaints/${complaint.body.data._id}`;
    await request(app)
      .post(`${complaintPath}/messages`)
      .set(foremanAuth)
      .send({ message: "Checking" })
      .expect(200);
    await request(app)
      .put(`${complaintPath}/status`)
      .set(foremanAuth)
      .send({ status: "RESOLVED" })
      .expect(403);
    await request(app)
      .put(`${complaintPath}/status`)
      .set(adminAuth)
      .send({ status: "RESOLVED" })
      .expect(200);
    await request(app)
      .post(`${complaintPath}/reopen`)
      .set(workerAuth)
      .expect(200);
    await request(app).get(`${api}/notifications`).set(workerAuth).expect(200);

    await request(app)
      .post(`${api}/general-expenses`)
      .set(foremanAuth)
      .send({
        title: "Tools",
        category: "TOOLS",
        amountMinor: 100,
        currency: "AED",
      })
      .expect(403);
    const general = await request(app)
      .post(`${api}/general-expenses`)
      .set(adminAuth)
      .send({ amountMinor: 100, expenseDate: new Date().toISOString() })
      .expect(200);
    expect(general.body.data).toMatchObject({
      title: "General expense",
      category: "MISCELLANEOUS",
      paymentMethod: "CASH",
      attachments: [],
    });
    await request(app)
      .get(`${api}/general-expenses`)
      .set(foremanAuth)
      .expect(200);
    await request(app).get(`${api}/reports/export`).set(adminAuth).expect(200);
    await request(app)
      .get(`${api}/reports/summary`)
      .set(foremanAuth)
      .expect(200);
    await request(app).get(`${api}/storage`).set(adminAuth).expect(200);
    const statement = await request(app)
      .get(`${api}/reports/export`)
      .set(workerAuth)
      .expect(200);
    expect(statement.text).toContain(id && first.body.data.transactionId);
    expect(statement.text).not.toContain(
      otherTransaction.body.data.transactionId
    );
    expect(statement.text).not.toContain("GENERAL_EXPENSE");

    const dashboard = await request(app)
      .get(`${api}/dashboard`)
      .set(workerAuth)
      .expect(200);
    const adminDashboard = await request(app)
      .get(`${api}/dashboard`)
      .set(adminAuth)
      .expect(200);
    expect(adminDashboard.body.data.periods.AED.month).toBeGreaterThanOrEqual(
      50125
    );
    const foremanDashboard = await request(app)
      .get(`${api}/dashboard`)
      .set(foremanAuth)
      .expect(200);
    expect(foremanDashboard.body.data.recordedByMe).toEqual([
      { _id: "AED", amountMinor: 50125 },
    ]);
    expect(dashboard.body.data.transactions).toEqual([
      { _id: { currency: "AED", type: "DIRECT_PAYMENT" }, amountMinor: 50125 },
    ]);
    await request(app)
      .post(`${api}/transactions/${id}/remove`)
      .set(adminAuth)
      .send({ reason: "QA reversal" })
      .expect(200);
    await request(app).get(mediaPath).set(workerAuth).expect(404);
    await request(app).get(mediaPath).set(adminAuth).expect(200);
    await request(app)
      .post(`${api}/transactions/${id}/restore`)
      .set(adminAuth)
      .send({ reason: "QA restore" })
      .expect(200);
    await request(app).get(mediaPath).set(workerAuth).expect(200);
    expect(await AuditLog.countDocuments({ affectedRecordId: id })).toBe(3);

    const newAssignment = await request(app)
      .post(`${api}/foremen`)
      .set(adminAuth)
      .send({ name: "Other foreman", mobile: "+971555000004" })
      .expect(200);
    await request(app)
      .put(`${api}/workers/${second._id}`)
      .set(adminAuth)
      .send({ assignedForeman: newAssignment.body.data.id })
      .expect(200);
    await request(app)
      .get(`${api}/transactions/${otherTransaction.body.data._id}`)
      .set(foremanAuth)
      .expect(404);
    const assigned = await request(app)
      .get(`${api}/workers`)
      .set(foremanAuth)
      .expect(200);
    expect(
      assigned.body.data.map((record: { _id: string }) => record._id)
    ).toEqual([profile._id]);

    await request(app)
      .put(`${api}/workers/${profile._id}`)
      .set(foremanAuth)
      .send({ accountStatus: "INACTIVE" })
      .expect(200);
    await request(app).get(`${api}/dashboard`).set(workerAuth).expect(401);
  }, 30_000);
  it("cleans interrupted staged uploads and their GridFS chunks", async () => {
    const uploader = await User.findOne({ employeeId: "QAADMIN" }).orFail();
    const db = mongoose.connection.db!;
    const bucket = new GridFSBucket(db, { bucketName: env.gridfsBucket });
    const fileId = new ObjectId();
    await pipeline(
      Readable.from([Buffer.from("QA staged data")]),
      bucket.openUploadStreamWithId(fileId, "staged-test")
    );
    const attachment = await MediaAttachment.create({
      gridFsFileId: fileId,
      originalName: "staged-test",
      mimeType: "application/pdf",
      fileSize: 14,
      mediaType: "DOCUMENT",
      entityType: "WORKER_TRANSACTION",
      uploadedBy: uploader._id,
      uploaderRole: "ADMIN",
      status: "STAGED",
    });
    await MediaAttachment.updateOne(
      { _id: attachment._id },
      { $set: { updatedAt: new Date(0) } },
      { timestamps: false }
    );
    await cleanupStagedMedia();
    expect(await MediaAttachment.exists({ _id: attachment._id })).toBeNull();
    expect(
      await db
        .collection(`${env.gridfsBucket}.files`)
        .countDocuments({ _id: fileId })
    ).toBe(0);
    expect(
      await db
        .collection(`${env.gridfsBucket}.chunks`)
        .countDocuments({ files_id: fileId })
    ).toBe(0);
  });
});
