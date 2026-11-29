import bcrypt from "bcryptjs";
import jwt, { JwtPayload, SignOptions } from "jsonwebtoken";
import { createHash, randomUUID } from "crypto";
import rateLimit from "express-rate-limit";
import { User, RefreshToken } from "../models/core";
import { env } from "../config/env";
import { authenticateClientAccess, AuthedRequest } from "../middleware/auth";
import { ok, fail } from "../utils/response";
import { asyncRouter } from "../utils/router";

const r = asyncRouter();
const hashToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");
const accountData = (user: any) => ({
  id: user._id,
  employeeId: user.employeeId,
  name: user.name,
  role: user.role,
  preferredLanguage: user.preferredLanguage,
  mustChangePassword: user.mustChangePassword,
});

async function issueSession(user: any) {
  const claims = { sub: String(user._id), version: user.sessionVersion || "" };
  const accessToken = jwt.sign(claims, env.accessSecret, {
    expiresIn: env.accessExpiry as SignOptions["expiresIn"],
  });
  const refreshToken = jwt.sign(
    { ...claims, jti: randomUUID() },
    env.refreshSecret,
    {
      expiresIn: env.refreshExpiry as SignOptions["expiresIn"],
    }
  );
  const { exp } = jwt.decode(refreshToken) as JwtPayload;
  await RefreshToken.create({
    userId: user._id,
    tokenHash: hashToken(refreshToken),
    expiresAt: new Date(exp! * 1000),
  });
  return { accessToken, refreshToken, user: accountData(user) };
}

r.post(
  "/login",
  rateLimit({
    windowMs: 15 * 60_000,
    limit: 20,
    standardHeaders: "draft-7",
    legacyHeaders: false,
  }),
  async (req, res) => {
    const { identifier, password } = req.body ?? {};
    if (
      typeof identifier !== "string" ||
      !identifier.trim() ||
      identifier.length > 120 ||
      typeof password !== "string" ||
      !password ||
      Buffer.byteLength(password) > 72
    ) {
      return fail(
        res,
        400,
        "VALIDATION",
        "Employee ID/mobile number and password are required"
      );
    }
    const login = identifier.trim();
    const user = await User.findOne({
      $or: [{ employeeId: login.toUpperCase() }, { mobile: login }],
      active: true,
    }).select("+passwordHash");
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      return fail(res, 401, "INVALID_CREDENTIALS", "Invalid login credentials");
    }
    return ok(res, await issueSession(user));
  }
);

r.post("/refresh", async (req, res) => {
  const { refreshToken } = req.body ?? {};
  if (typeof refreshToken !== "string")
    return fail(res, 400, "VALIDATION", "Refresh token required");
  let payload: JwtPayload;
  try {
    payload = jwt.verify(refreshToken, env.refreshSecret, {
      algorithms: ["HS256"],
    }) as JwtPayload;
  } catch {
    return fail(res, 401, "INVALID_REFRESH", "Refresh token invalid");
  }
  const user = await User.findById(payload.sub);
  if (
    !user?.active ||
    (payload.version ?? "") !== (user.sessionVersion ?? "")
  ) {
    return fail(res, 401, "SESSION_INVALID", "Session is invalid or revoked");
  }
  const now = new Date();
  const previous = await RefreshToken.findOneAndUpdate(
    {
      userId: user._id,
      tokenHash: hashToken(refreshToken),
      revokedAt: null,
      expiresAt: { $gt: now },
    },
    { $set: { revokedAt: now } }
  );
  if (!previous)
    return fail(res, 401, "SESSION_INVALID", "Session is invalid or revoked");
  return ok(res, await issueSession(user));
});

r.post("/logout", authenticateClientAccess, async (req: AuthedRequest, res) => {
  await User.updateOne(
    { _id: req.user._id },
    { $set: { sessionVersion: randomUUID() } }
  );
  await RefreshToken.updateMany(
    { userId: req.user._id, revokedAt: null },
    { $set: { revokedAt: new Date() } }
  );
  return ok(res, null, "Logged out");
});

r.post("/change-password", authenticateClientAccess, async (req: AuthedRequest, res) => {
  const { currentPassword, newPassword } = req.body ?? {};
  if (
    typeof newPassword !== "string" ||
    newPassword.length < 8 ||
    Buffer.byteLength(newPassword) > 72
  ) {
    return fail(
      res,
      400,
      "VALIDATION",
      "Password must contain at least 8 characters and at most 72 bytes"
    );
  }
  const user = await User.findById(req.user._id).select("+passwordHash");
  if (!user?.active)
    return fail(res, 401, "ACCOUNT_INACTIVE", "Account is inactive");
  if (
    typeof currentPassword !== "string" ||
    !(await bcrypt.compare(currentPassword, user.passwordHash))
  ) {
    return fail(res, 400, "INVALID_PASSWORD", "Current password is incorrect");
  }
  user.passwordHash = await bcrypt.hash(newPassword, 12);
  user.mustChangePassword = false;
  user.sessionVersion = randomUUID();
  await user.save();
  await RefreshToken.updateMany(
    { userId: user._id, revokedAt: null },
    { $set: { revokedAt: new Date() } }
  );
  return ok(res, await issueSession(user), "Password changed");
});

export default r;
