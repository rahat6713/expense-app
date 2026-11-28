import { randomUUID } from "crypto";
import express from "express";
import helmet from "helmet";
import cors from "cors";
import compression from "compression";
import rateLimit from "express-rate-limit";
import authRoutes from "./routes/auth";
import coreRoutes from "./routes/core";
import mediaRoutes from "./routes/media";
import extraRoutes from "./routes/extra";
import storageRoutes from "./routes/storage";
import openapiRoutes from "./routes/openapi";
export const app = express();
app.disable("x-powered-by");
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use(cors({ origin: true, credentials: false }));
app.use(compression());
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));
app.use(
  "/api",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
  })
);
if (process.env.NODE_ENV === "production") {
  app.use((req, res, next) => {
    const started = Date.now();
    const requestId = randomUUID();
    res.setHeader("X-Request-ID", requestId);
    res.on("finish", () =>
      console.info(
        JSON.stringify({
          requestId,
          method: req.method,
          route: req.route?.path ?? "unmatched",
          status: res.statusCode,
          durationMs: Date.now() - started,
        })
      )
    );
    next();
  });
}
app.get("/api/v1/health", (req, res) =>
  res.json({
    success: true,
    data: { status: "ok", time: new Date().toISOString() },
  })
);
app.use("/api/v1/auth", authRoutes);
app.use("/api/v1", openapiRoutes);
app.use("/api/v1/media", mediaRoutes);
app.use("/api/v1/storage", storageRoutes);
app.use("/api/v1", extraRoutes, coreRoutes);

app.use(
  (
    err: any,
    _req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (res.headersSent) return next(err);
    const status = ["ValidationError", "CastError"].includes(err.name)
      ? 400
      : err.code === 11000 || err.name === "VersionError"
      ? 409
      : err.code === "LIMIT_FILE_SIZE"
      ? 413
      : Number.isInteger(err.status) && err.status >= 400 && err.status <= 599
      ? err.status
      : 500;
    if (status >= 500)
      console.error(
        JSON.stringify({
          name: err.name,
          code: err.code,
          requestId: res.getHeader("X-Request-ID"),
        })
      );
    res.status(status).json({
      success: false,
      error: {
        code: status === 500 ? "INTERNAL_ERROR" : "REQUEST_FAILED",
        message:
          status >= 500
            ? "Unexpected server error"
            : "The request could not be processed",
      },
    });
  }
);
