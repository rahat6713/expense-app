import { Router, RequestHandler } from "express";

export function asyncRouter() {
  const router = Router();
  for (const method of ["get", "post", "put", "patch", "delete"] as const) {
    const register = router[method].bind(router);
    router[method] = ((path: string, ...handlers: RequestHandler[]) =>
      register(
        path,
        ...handlers.map(
          (handler) =>
            ((req, res, next) => {
              Promise.resolve()
                .then(() => handler(req, res, next))
                .catch(next);
            }) as RequestHandler
        )
      )) as (typeof router)[typeof method];
  }
  return router;
}
