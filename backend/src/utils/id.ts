import { randomBytes } from "crypto";

function generateId(prefix: string) {
  return `${prefix}-${randomBytes(8).toString("hex").toUpperCase()}`;
}

export const generateWorkerId = () => generateId("WKR");
export const generateTransactionId = () => generateId("TXN");
export const generateExpenseId = () => generateId("EXP");
export const generateComplaintId = () => generateId("CMP");
