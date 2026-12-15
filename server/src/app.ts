import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './config/env.js';
import { prisma } from './config/prisma.js';
import { apiRateLimiter } from './middleware/rateLimiter.js';
import { errorHandler } from './middleware/errorHandler.js';

import authRoutes from './routes/auth.js';
import archiveRoutes from './routes/archive.js';
import dashboardRoutes from './routes/dashboard.js';
import branchRoutes from './routes/branches.js';
import academicRoutes from './routes/academics.js';
import studentRoutes from './routes/students.js';
import teacherRoutes from './routes/teachers.js';
import feeRoutes from './routes/fees.js';
import paymentRoutes from './routes/payments.js';
import receiptRoutes from './routes/receipts.js';
import reportRoutes from './routes/reports.js';
import notificationRoutes from './routes/notifications.js';
import activityLogRoutes from './routes/activityLogs.js';
import settingsRoutes from './routes/settings.js';
import { resolveEmailLogoAsset } from './services/emailOtpService.js';
import { resolveFounderSignaturePath } from './services/pdfDesignSystem.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) {
          callback(null, true);
          return;
        }
        const normalized = origin.replace(/\/+$/, '');
        if (env.allowedOrigins.includes(normalized)) {
          callback(null, true);
          return;
        }
        callback(new Error(`Origin ${origin} not allowed by CORS`));
      },
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
      credentials: true,
      optionsSuccessStatus: 204,
    })
  );

  app.use(express.json({ limit: '2mb' }));

  app.use('/api', apiRateLimiter);

  app.get('/api/health', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({
        status: 'ok',
        service: 'Lakshya Academy API',
        database: 'connected',
        timestamp: new Date().toISOString(),
      });
    } catch {
      res.status(503).json({
        status: 'degraded',
        service: 'Lakshya Academy API',
        database: 'disconnected',
        timestamp: new Date().toISOString(),
      });
    }
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/archive', archiveRoutes);
  app.use('/api/dashboard', dashboardRoutes);
  app.use('/api/branches', branchRoutes);
  app.use('/api/academics', academicRoutes);
  app.use('/api/students', studentRoutes);
  app.use('/api/teachers', teacherRoutes);
  app.use('/api/staff', teacherRoutes);
  app.use('/api/fees', feeRoutes);
  app.use('/api/payments', paymentRoutes);
  app.use('/api/receipts', receiptRoutes);
  app.use('/api/reports', reportRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/activity-logs', activityLogRoutes);
  app.use('/api/settings', settingsRoutes);

  app.get('/branding/lakshya-logo.jpg', (_req, res) => {
    const asset = resolveEmailLogoAsset();
    if (!asset) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', asset.contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(asset.filePath);
  });

  app.get('/branding/founder-signature.png', (_req, res) => {
    const sigPath = resolveFounderSignaturePath();
    if (!sigPath) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(sigPath);
  });

  app.use(errorHandler);
  return app;
}
