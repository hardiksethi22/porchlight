import express, { type Express, type Request, type RequestHandler, type Response } from 'express';
import type { HomelabConfig } from '../../shared/types.js';
import { isReadOnlyMode } from '../auth.js';
import {
  downloadServerFile,
  FileExistsError,
  listServerFiles,
  MAX_UPLOAD_BYTES,
  readServerFile,
  uploadServerFile,
  validateUploadFilename,
} from '../files.js';
import { buildFileDownloadHeaders, fileErrorStatus } from '../httpSecurity.js';

export function registerFileRoutes(
  app: Express,
  config: HomelabConfig,
  isReqDemo: (req: Request) => boolean,
  requireFilePin: (req: Request, res: Response) => boolean,
  mutationLimiter: RequestHandler,
  errorMessage: (err: unknown) => string,
): void {
  app.get('/api/files/list', mutationLimiter, async (req, res) => {
    if (!requireFilePin(req, res)) return;
    const serverId = typeof req.query.serverId === 'string' ? req.query.serverId : '';
    const rawPath = typeof req.query.path === 'string' ? req.query.path : undefined;
    const server = config.servers.find((s) => s.id === serverId);
    if (!server) {
      res.status(400).json({ error: 'Unknown serverId' });
      return;
    }
    try {
      const payload = await listServerFiles(config, server, rawPath, isReqDemo(req));
      res.json(payload);
    } catch (err) {
      res.status(fileErrorStatus(err)).json({ error: errorMessage(err) });
    }
  });

  app.get('/api/files/read', mutationLimiter, async (req, res) => {
    if (!requireFilePin(req, res)) return;
    const serverId = typeof req.query.serverId === 'string' ? req.query.serverId : '';
    const rawPath = typeof req.query.path === 'string' ? req.query.path : '';
    const server = config.servers.find((s) => s.id === serverId);
    if (!server || !rawPath.trim()) {
      res.status(400).json({ error: 'serverId and path are required' });
      return;
    }
    try {
      const payload = await readServerFile(config, server, rawPath, isReqDemo(req));
      res.json(payload);
    } catch (err) {
      res.status(fileErrorStatus(err)).json({ error: errorMessage(err) });
    }
  });

  app.get('/api/files/download', mutationLimiter, async (req, res) => {
    if (!requireFilePin(req, res)) return;
    const serverId = typeof req.query.serverId === 'string' ? req.query.serverId : '';
    const rawPath = typeof req.query.path === 'string' ? req.query.path : '';
    const inline = req.query.inline === '1';
    const server = config.servers.find((s) => s.id === serverId);
    if (!server || !rawPath.trim()) {
      res.status(400).json({ error: 'serverId and path are required' });
      return;
    }
    try {
      const file = await downloadServerFile(config, server, rawPath, isReqDemo(req));
      // Remote file content is untrusted: only raster images may render inline, and the
      // sandbox CSP stops HTML/SVG from executing script in the dashboard origin.
      const disposition = buildFileDownloadHeaders(file.name, file.mimeType, inline);
      for (const [key, value] of Object.entries(disposition)) {
        res.setHeader(key, value);
      }
      res.send(file.data);
    } catch (err) {
      res.status(fileErrorStatus(err)).json({ error: errorMessage(err) });
    }
  });

  app.post(
    '/api/files/upload',
    mutationLimiter,
    express.raw({ type: () => true, limit: MAX_UPLOAD_BYTES + 1024 }),
    async (req, res) => {
      if (isReadOnlyMode()) {
        res.status(403).json({ error: 'File uploads disabled in READ_ONLY mode' });
        return;
      }
      if (!requireFilePin(req, res)) return;
      if (isReqDemo(req)) {
        res.status(403).json({ error: 'File uploads are disabled in Demo Mode' });
        return;
      }

      const serverId = typeof req.query.serverId === 'string' ? req.query.serverId : '';
      const rawDir = typeof req.query.path === 'string' ? req.query.path : '~';
      const rawFilename = typeof req.query.filename === 'string' ? req.query.filename : '';
      const server = config.servers.find((s) => s.id === serverId);

      if (!server || !rawFilename.trim()) {
        res.status(400).json({ error: 'serverId and filename are required' });
        return;
      }

      let safeName: string;
      try {
        safeName = validateUploadFilename(rawFilename);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid filename' });
        return;
      }

      const rawBody: unknown = req.body;
      const data =
        typeof rawBody === 'object' && rawBody !== null && !Array.isArray(rawBody) && Buffer.isBuffer(rawBody)
          ? Buffer.from(rawBody)
          : Buffer.alloc(0);
      if (data.length > MAX_UPLOAD_BYTES) {
        res.status(413).json({
          error: `File exceeds ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB upload limit`,
        });
        return;
      }

      const overwrite =
        typeof req.query.overwrite === 'string' &&
        (req.query.overwrite === '1' || req.query.overwrite === 'true');
      try {
        const result = await uploadServerFile(config, server, rawDir, safeName, data, false, { overwrite });
        res.status(201).json({ ok: true, ...result });
      } catch (err) {
        if (err instanceof FileExistsError) {
          res.status(409).json({ error: err.message, code: err.code });
          return;
        }
        const msg = errorMessage(err);
        const status = msg.toLowerCase().includes('invalid') ? 400 : 502;
        res.status(status).json({ error: msg });
      }
    },
  );
}
