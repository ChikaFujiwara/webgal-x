import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { SHELL_DIRS, SHELL_FILES } from './shell.js';

const MIME_TYPES: Record<string, string> = {
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

type ConnectMiddleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => void;

function serveFileWithRange(req: IncomingMessage, res: ServerResponse, filePath: string): void {
  const stat = fs.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
  const total = stat.size;
  const rangeHeader = req.headers.range;

  res.setHeader('Content-Type', contentType);
  res.setHeader('Accept-Ranges', 'bytes');

  if (rangeHeader && /^bytes=/i.test(rangeHeader)) {
    const match = rangeHeader.replace(/^bytes=/i, '').split(',')[0]?.trim().match(/^(\d*)-(\d*)$/);
    if (match) {
      const start = match[1] ? Number.parseInt(match[1], 10) : 0;
      const end = match[2] ? Math.min(Number.parseInt(match[2], 10), total - 1) : total - 1;
      if (Number.isFinite(start) && Number.isFinite(end) && start >= 0 && start <= end && start < total) {
        res.statusCode = 206;
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
        res.setHeader('Content-Length', String(end - start + 1));
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        fs.createReadStream(filePath, { start, end }).pipe(res);
        return;
      }
      res.statusCode = 416;
      res.setHeader('Content-Range', `bytes */${total}`);
      res.end();
      return;
    }
  }

  res.statusCode = 200;
  res.setHeader('Content-Length', String(total));
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(filePath).pipe(res);
}

function safeResolveUnderDir(baseDir: string, relPath: string): string | null {
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, relPath);
  if (resolved === normalizedBase || resolved.startsWith(normalizedBase + path.sep)) {
    return resolved;
  }
  return null;
}

export function createStaticMountMiddleware(urlPrefix: string, dir: string): ConnectMiddleware {
  const normalizedPrefix = urlPrefix.endsWith('/') ? urlPrefix : `${urlPrefix}/`;
  const resolvedRoot = path.resolve(dir);

  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }
    const rawUrl = (req.url ?? '').split('?')[0];
    if (!rawUrl.startsWith(normalizedPrefix)) {
      next();
      return;
    }

    let decodedRel: string;
    try {
      decodedRel = decodeURIComponent(rawUrl.slice(normalizedPrefix.length));
    } catch {
      res.statusCode = 400;
      res.end('Bad Request');
      return;
    }

    const filePath = safeResolveUnderDir(resolvedRoot, decodedRel);
    if (!filePath || !fs.existsSync(filePath)) {
      next();
      return;
    }

    try {
      if (!fs.statSync(filePath).isFile()) {
        next();
        return;
      }
      serveFileWithRange(req, res, filePath);
    } catch {
      next();
    }
  };
}

export function createShellStaticMiddleware(shellDir: string, publicDir: string | false): ConnectMiddleware {
  const resolvedShell = path.resolve(shellDir);
  const resolvedPublic = publicDir ? path.resolve(publicDir) : null;
  const shellFileSet = new Set<string>(SHELL_FILES);
  const shellDirPrefixes = SHELL_DIRS.map((d) => `/${d}/`);

  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }
    const rawUrl = (req.url ?? '').split('?')[0];
    const cleanName = rawUrl.startsWith('/') ? rawUrl.slice(1) : rawUrl;
    const isShellFile = shellFileSet.has(cleanName);
    const isShellDirFile = shellDirPrefixes.some((p) => rawUrl.startsWith(p));
    if (!isShellFile && !isShellDirFile) {
      next();
      return;
    }

    let decodedRel: string;
    try {
      decodedRel = decodeURIComponent(cleanName);
    } catch {
      next();
      return;
    }

    if (resolvedPublic) {
      const overridePath = safeResolveUnderDir(resolvedPublic, decodedRel);
      if (overridePath && fs.existsSync(overridePath) && fs.statSync(overridePath).isFile()) {
        next();
        return;
      }
    }

    const filePath = safeResolveUnderDir(resolvedShell, decodedRel);
    if (!filePath || !fs.existsSync(filePath)) {
      next();
      return;
    }

    try {
      if (!fs.statSync(filePath).isFile()) {
        next();
        return;
      }
      serveFileWithRange(req, res, filePath);
    } catch {
      next();
    }
  };
}
