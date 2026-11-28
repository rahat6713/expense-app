import { AuditLog } from "../models/core";
export async function audit(
  user: any,
  action: string,
  recordId: any,
  previousValues: any,
  updatedValues: any,
  reason?: string
) {
  await AuditLog.create({
    userId: user._id,
    userName: user.name,
    userRole: user.role,
    action,
    affectedRecordId: recordId,
    previousValues,
    updatedValues,
    reason,
  });
}
