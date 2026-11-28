import mongoose from "mongoose";

const megabyte = 1024 * 1024;

export function settingNumber(name: string, fallback: number) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export const storageThresholds = {
  warning: settingNumber("STORAGE_WARNING_PERCENTAGE", 70),
  critical: settingNumber("STORAGE_CRITICAL_PERCENTAGE", 85),
  emergency: settingNumber("STORAGE_EMERGENCY_PERCENTAGE", 95),
};
export const storageAllowance =
  settingNumber("STORAGE_ALLOWANCE_MB", 512) * megabyte;

export async function databaseBytes() {
  const stats = await mongoose.connection.db!.stats();
  return Number(stats.dataSize ?? 0) + Number(stats.indexSize ?? 0);
}

export function storageLevel(usagePercent: number) {
  if (usagePercent >= storageThresholds.emergency) return "EMERGENCY";
  if (usagePercent >= storageThresholds.critical) return "CRITICAL";
  if (usagePercent >= storageThresholds.warning) return "WARNING";
  return "NORMAL";
}
