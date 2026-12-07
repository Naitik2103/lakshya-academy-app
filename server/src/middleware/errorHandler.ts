import { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';

export class AppError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function errorHandler(err: Error, _req: Request, res: Response, _next: NextFunction) {
  if (err.message.includes('not allowed by CORS')) {
    res.status(403).json({ error: 'CORS configuration error: origin not permitted' });
    return;
  }
  if (err instanceof AppError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  if (
    err instanceof Prisma.PrismaClientInitializationError ||
    (err instanceof Prisma.PrismaClientKnownRequestError &&
      (err.code === 'P1001' || err.code === 'P1002'))
  ) {
    console.error('[Database Error]', err.message);
    res.status(503).json({ error: 'Database connection failed. Please try again shortly.' });
    return;
  }
  console.error('[API Error]', err.message);
  res.status(500).json({ error: 'An internal server error occurred' });
}
