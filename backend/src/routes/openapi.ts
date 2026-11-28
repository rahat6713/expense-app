import { Router } from "express";
import swaggerUi from "swagger-ui-express";

type OperationOptions = {
  id?: string;
  public?: boolean;
  body?: "json" | "file";
  response?: string;
};

function operation(summary: string, options: OperationOptions = {}) {
  const id = options.id;
  return {
    summary,
    ...(options.public ? { security: [] } : {}),
    ...(id
      ? {
          parameters: [
            {
              name: id,
              in: "path",
              required: true,
              schema: { type: "string" },
            },
          ],
        }
      : {}),
    ...(options.body
      ? {
          requestBody: {
            required: true,
            content:
              options.body === "file"
                ? {
                    "multipart/form-data": {
                      schema: {
                        type: "object",
                        required: ["entityType", "entityId", "file"],
                        properties: {
                          entityType: {
                            type: "string",
                            enum: [
                              "WORKER_PROFILE",
                              "WORKER_TRANSACTION",
                              "GENERAL_EXPENSE",
                              "COMPLAINT",
                              "COMPLAINT_MESSAGE",
                            ],
                          },
                          entityId: { type: "string" },
                          file: { type: "string", format: "binary" },
                        },
                      },
                    },
                  }
                : {
                    "application/json": {
                      schema: { type: "object", additionalProperties: true },
                    },
                  },
          },
        }
      : {}),
    responses: {
      200: { description: options.response ?? "Successful operation" },
      400: { description: "Invalid request" },
      ...(options.public
        ? {}
        : {
            401: { description: "Authentication required" },
            403: { description: "Permission denied" },
          }),
      ...(id ? { 404: { description: "Record unavailable" } } : {}),
    },
  };
}

const json = { body: "json" } as const;
const id = { id: "id" };
const attachment = { id: "attachmentId" };
const spec = {
  openapi: "3.0.3",
  info: { title: "Worker & Expense Management API", version: "1.0.0" },
  servers: [{ url: "/api/v1" }],
  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
    },
  },
  security: [{ bearerAuth: [] }],
  paths: {
    "/health": { get: operation("Service health", { public: true }) },
    "/auth/login": {
      post: operation("Sign in with identifier and password", {
        ...json,
        public: true,
      }),
    },
    "/auth/refresh": {
      post: operation("Rotate a refresh token", { ...json, public: true }),
    },
    "/auth/logout": { post: operation("Revoke account sessions") },
    "/auth/change-password": {
      post: operation("Change the current password", { ...json }),
    },
    "/users": {
      post: operation("Create an Admin or Foreman account (Admin)", json),
    },
    "/users/me": { get: operation("Current account") },
    "/users/me/language": { put: operation("Set preferred language", json) },
    "/users/{id}/reset-password": {
      post: operation("Reset a user password (Admin)", id),
    },
    "/foremen": {
      get: operation("List foremen (Admin)"),
      post: operation("Create a foreman account (Admin)", json),
    },
    "/foremen/{id}": {
      put: operation("Update foreman profile and activation (Admin)", {
        ...id,
        ...json,
      }),
    },
    "/workers": {
      get: operation("Search and page through visible workers"),
      post: operation("Create a worker account", json),
    },
    "/workers/{id}": {
      put: operation("Update worker details, activation or assignment", {
        ...id,
        ...json,
      }),
    },
    "/transactions": {
      get: operation("Filter and page through visible worker transactions"),
      post: operation(
        "Record a worker transaction using an idempotency key",
        json
      ),
    },
    "/transactions/{id}": {
      get: operation("Read an authorized transaction", id),
      put: operation("Edit a transaction with a reason", { ...id, ...json }),
    },
    "/transactions/{id}/remove": {
      post: operation("Soft-delete a transaction with a reason", {
        ...id,
        ...json,
      }),
    },
    "/transactions/{id}/restore": {
      post: operation("Restore a transaction with a reason (Admin)", {
        ...id,
        ...json,
      }),
    },
    "/general-expenses": {
      get: operation("List general expenses (staff)"),
      post: operation("Add a general expense (Admin)", json),
    },
    "/general-expenses/{id}": {
      put: operation("Edit a general expense with a reason (Admin)", {
        ...id,
        ...json,
      }),
    },
    "/general-expenses/{id}/remove": {
      post: operation("Remove a general expense with a reason (Admin)", {
        ...id,
        ...json,
      }),
    },
    "/categories": {
      get: operation("List active expense categories"),
      post: operation("Add an expense category (Admin)", json),
    },
    "/categories/{id}": {
      put: operation("Rename or deactivate an expense category (Admin)", {
        ...id,
        ...json,
      }),
    },
    "/complaints": {
      get: operation("List authorized complaints"),
      post: operation("Submit a complaint (Worker)", json),
    },
    "/complaints/{id}": {
      get: operation("Read a complaint and conversation", id),
    },
    "/complaints/{id}/messages": {
      post: operation("Reply to a complaint", { ...id, ...json }),
    },
    "/complaints/{id}/status": {
      put: operation("Update complaint status (staff)", { ...id, ...json }),
    },
    "/complaints/{id}/reopen": {
      post: operation("Reopen an eligible complaint (Worker)", id),
    },
    "/media/limits": {
      get: operation("Configured media byte and duration limits"),
    },
    "/media/upload": {
      post: operation("Upload a file to an authorized record", {
        body: "file",
      }),
    },
    "/media/{attachmentId}": {
      get: operation("Stream a GridFS attachment (supports Range)", attachment),
      delete: operation("Remove an attachment from view", attachment),
    },
    "/media/{attachmentId}/thumbnail": {
      get: operation("Stream an authorized image thumbnail", attachment),
    },
    "/media/{attachmentId}/metadata": {
      get: operation("Read attachment metadata", attachment),
    },
    "/notifications": {
      get: operation("Page through notifications and read the unread count"),
    },
    "/notifications/{id}/read": {
      post: operation("Mark one notification read", id),
    },
    "/notifications/read-all": {
      post: operation("Mark all notifications read"),
    },
    "/reports/summary": {
      get: operation("Financial and complaint summaries (staff)"),
    },
    "/reports/export": {
      get: operation("Export CSV financial records or an own-worker statement"),
    },
    "/dashboard": { get: operation("Role-based dashboard totals") },
    "/audit-logs": { get: operation("List audit entries (Admin)") },
    "/settings": {
      get: operation("Application settings (Admin)"),
      put: operation("Update settings (Admin)", json),
    },
    "/storage": {
      get: operation("Database and GridFS storage estimates (Admin)"),
    },
  },
};

const r = Router();
r.use("/docs", swaggerUi.serve, swaggerUi.setup(spec));
r.get("/openapi.json", (_req, res) => res.json(spec));
export default r;
