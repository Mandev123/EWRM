const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const { URL } = require('node:url');
const config = require('./config');
const { createDatabase } = require('./db/database');
const { seedDatabase } = require('./db/seed');
const { handleApiRequest } = require('./router');
const { createBackup } = require('./modules/backup');
const { ensureUserGuidePdfs } = require('./utils/pdfGuides');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml'
};

function serveStaticFile(res, rootDir, relPath) {
  const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(rootDir, safePath);
  if (!fullPath.startsWith(path.resolve(rootDir))) {
    res.writeHead(403);
    res.end('Forbidden');
    return true;
  }
  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    return false;
  }
  const ext = path.extname(fullPath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const content = fs.readFileSync(fullPath);
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': content.length
  });
  res.end(content);
  return true;
}

function createAppServer(options = {}) {
  const dbPath = options.dbPath || config.DB_PATH;
  const uploadDir = options.uploadDir || config.UPLOAD_DIR;
  const backupDir = options.backupDir || config.BACKUP_DIR;
  const publicDir = options.publicDir || config.PUBLIC_DIR;

  fs.mkdirSync(uploadDir, { recursive: true });
  fs.mkdirSync(backupDir, { recursive: true });
  ensureUserGuidePdfs(path.join(publicDir, 'docs'));

  const db = options.db || createDatabase(dbPath);
  if (options.autoSeed !== false) {
    seedDatabase(db, { uploadDir });
  }

  const requestHandler = async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');

    const handled = await handleApiRequest(req, res, db, {
      dbPath,
      uploadDir,
      backupDir
    });
    if (handled) return;

    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    let pathname = decodeURIComponent(url.pathname);

    if (pathname.startsWith('/uploads/')) {
      const rel = pathname.slice('/uploads/'.length);
      if (serveStaticFile(res, uploadDir, rel)) return;
      res.writeHead(404);
      res.end('File not found');
      return;
    }

    if (pathname === '/') pathname = '/index.html';
    if (serveStaticFile(res, publicDir, pathname.slice(1))) return;

    // Fallback to SPA index.html for unknown frontend routes
    if (serveStaticFile(res, publicDir, 'index.html')) return;
    res.writeHead(404);
    res.end('Not found');
  };

  let server;
  const useHttps = options.useHttps ?? config.USE_HTTPS;
  if (useHttps) {
    const keyPath = path.join(config.CERT_DIR, 'server.key');
    const certPath = path.join(config.CERT_DIR, 'server.crt');
    if (fs.existsSync(keyPath) && fs.existsSync(certPath)) {
      server = https.createServer(
        { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) },
        requestHandler
      );
    } else {
      console.warn('HTTPS requested but TLS cert/key not found in data/certs; falling back to HTTP.');
      server = http.createServer(requestHandler);
    }
  } else {
    server = http.createServer(requestHandler);
  }

  let backupTimer = null;
  if (options.enableScheduledBackup !== false && dbPath !== ':memory:') {
    backupTimer = setInterval(() => {
      try {
        createBackup(db, { dbPath, backupDir, uploadDir });
      } catch (err) {
        console.error('Scheduled backup failed:', err);
      }
    }, config.BACKUP_INTERVAL_MS);
    if (backupTimer.unref) backupTimer.unref();
  }

  return {
    server,
    requestHandler,
    db,
    close: () =>
      new Promise((resolve) => {
        if (backupTimer) clearInterval(backupTimer);
        server.close(() => {
          try {
            db.close();
          } catch {
            // ignore
          }
          resolve();
        });
      })
  };
}

if (require.main === module) {
  const { server, close } = createAppServer();
  server.listen(config.PORT, config.HOST, () => {
    const proto = config.USE_HTTPS ? 'https' : 'http';
    console.log(`EWRM server running at ${proto}://${config.HOST}:${config.PORT}`);
  });
  process.on('SIGINT', async () => {
    await close();
    process.exit(0);
  });
  process.on('SIGTERM', async () => {
    await close();
    process.exit(0);
  });
}

module.exports = {
  createAppServer
};
