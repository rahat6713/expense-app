import { Response } from "express";
export const ok = (res: Response, data: any, message = "Success", meta?: any) =>
  res.json({ success: true, message, data, ...(meta ? { meta } : {}) });
export const fail = (
  res: Response,
  status: number,
  code: string,
  message: string,
  details?: any
) =>
  res
    .status(status)
    .json({
      success: false,
      error: { code, message, ...(details ? { details } : {}) },
    });
