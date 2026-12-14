import type { MiddlewareHandler } from "hono";
import { Hono } from "hono";
import type { CreateRunnerTask } from "@agentplat/runner";
import type { RunnerService } from "./runnerService.js";
export interface RunnerRoutesOptions {
  service: RunnerService;
  /** Opt in to cancellation and authorize it for the authenticated tenant and task. */
  authorizeCancellation?: (
    request: Request,
    tenant: string,
    taskId: string,
  ) => boolean | Promise<boolean>;
  authenticate: (request: Request) => Promise<string | null> | string | null;
}
export function createRunnerRoutes(
  options: RunnerRoutesOptions,
): Hono<{ Variables: { tenant: string } }> {
  const app = new Hono<{ Variables: { tenant: string } }>();
  const requireTenant: MiddlewareHandler<{
    Variables: { tenant: string };
  }> = async (c, next) => {
    const tenant = await options.authenticate(c.req.raw);
    if (!tenant?.trim()) return c.json({ error: "Unauthorized" }, 401);
    c.set("tenant", tenant.trim());
    await next();
  };
  app.use("/api/runner-tasks", requireTenant);
  app.use("/api/runner-tasks/*", requireTenant);
  app.use("/api/runners", requireTenant);
  app.post("/api/runner-tasks", async (c) => {
    let input: CreateRunnerTask;
    try {
      input = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON" }, 400);
    }
    try {
      return c.json(
        { data: await options.service.create(c.get("tenant"), input) },
        201,
      );
    } catch (e) {
      if (e instanceof TypeError) return c.json({ error: e.message }, 400);
      throw e;
    }
  });
  app.get("/api/runner-tasks/:id", async (c) => {
    const task = await options.service.get(c.get("tenant"), c.req.param("id"));
    return task
      ? c.json({ data: task })
      : c.json({ error: "Task not found" }, 404);
  });
  const authorizeCancellation = options.authorizeCancellation;
  if (authorizeCancellation) {
    app.post("/api/runner-tasks/:id/cancel", async (c) => {
      const tenant = c.get("tenant");
      const id = c.req.param("id");
      if (!(await authorizeCancellation(c.req.raw, tenant, id)))
        return c.json({ error: "Forbidden" }, 403);
      if (!options.service.repository.cancel)
        return c.json({ error: "Cancellation unavailable" }, 501);
      const task = await options.service.cancel(tenant, id);
      if (!task) return c.json({ error: "Task not found" }, 404);
      if (task.status !== "cancelled") return c.json({ data: task }, 409);
      return c.json({ data: task });
    });
  }
  app.get("/api/runners", async (c) =>
    c.json({ data: await options.service.list(c.get("tenant")) }),
  );
  return app;
}
