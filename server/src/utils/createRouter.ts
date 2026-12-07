import { Router, type RequestHandler } from 'express';

/**
 * Creates an Express 4 Router whose HTTP route handlers and middleware
 * automatically forward rejected async promises to Express errorHandler.
 */
export function createRouter(): Router {
  const router = Router();
  const methods = ['get', 'post', 'put', 'patch', 'delete'] as const;

  for (const method of methods) {
    const original = router[method].bind(router) as (...args: unknown[]) => Router;
    (router as unknown as Record<string, unknown>)[method] = (
      path: string,
      ...handlers: RequestHandler[]
    ) => {
      const wrapped = handlers.map((handler) => {
        if (handler.length === 4) return handler;
        const wrappedHandler: RequestHandler = (req, res, next) => {
          Promise.resolve(handler(req, res, next)).catch(next);
        };
        return wrappedHandler;
      });
      return original(path, ...wrapped);
    };
  }

  return router;
}
