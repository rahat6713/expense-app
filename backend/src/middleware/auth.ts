import { Request, Response, NextFunction } from "express";
import jwt, { JwtPayload } from "jsonwebtoken";
import { env } from "../config/env";
import { User, Role } from "../models/core";
import { fail } from "../utils/response";

export interface AuthedRequest extends Request {
  user?: any;
}

async function authenticateUser(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
  allowClient: boolean
) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer "))
    return fail(res, 401, "UNAUTHORIZED", "Authentication required");
  let payload: JwtPayload;
  try {
    payload = jwt.verify(header.slice(7), env.accessSecret, {
      algorithms: ["HS256"],
    }) as JwtPayload;
  } catch {
    return fail(res, 401, "INVALID_TOKEN", "Token is invalid or expired");
  }
  try {
    const user = await User.findById(payload.sub);
    if (!user?.active)
      return fail(res, 401, "ACCOUNT_INACTIVE", "Account is inactive");
    if ((payload.version ?? "") !== (user.sessionVersion ?? "")) {
      return fail(res, 401, "SESSION_INVALID", "Session is invalid or revoked");
    }
    if (
      user.mustChangePassword &&
      !(
        req.baseUrl.endsWith("/auth") &&
        ["/change-password", "/logout"].includes(req.path)
      )
    ) {
      return fail(
        res,
        403,
        "PASSWORD_CHANGE_REQUIRED",
        "Change your temporary password first"
      );
    }
    if (user.role === "CLIENT" && !allowClient)
      return fail(res, 403, "FORBIDDEN", "Insufficient permission");
    req.user = user;
    next();
  } catch (error) {
    next(error);
  }
}

export const authenticate = (req: AuthedRequest, res: Response, next: NextFunction) =>
  authenticateUser(req, res, next, false);

export const authenticateClientAccess = (req: AuthedRequest, res: Response, next: NextFunction) =>
  authenticateUser(req, res, next, true);

export function authorize(...roles: Role[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role))
      return fail(res, 403, "FORBIDDEN", "Insufficient permission");
    next();
  };
}
