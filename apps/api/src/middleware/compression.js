/**
 * Zero-dependency HTTP Response Compression Middleware (Brotli & Gzip via node:zlib)
 * Compresses compressible JSON/text API payloads >= threshold (default 1024 bytes)
 * asynchronously on the libuv threadpool, honoring RFC 9110 Accept-Encoding q-values
 * and stripping Content-Encoding on 204/304 responses.
 */
const zlib = require('node:zlib');

const COMPRESSIBLE_CONTENT_TYPE =
  /^(text\/|application\/(json|javascript|xml|xhtml\+xml)|image\/svg\+xml)/i;

function negotiateEncoding(acceptEncodingHeader) {
  const raw = String(acceptEncodingHeader || '').trim();
  if (!raw) return null;

  let brQ = null;
  let gzipQ = null;
  let starQ = null;

  for (const token of raw.split(',')) {
    const parts = token.trim().split(';').map((p) => p.trim());
    if (!parts[0]) continue;
    const coding = parts[0].toLowerCase();
    let q = 1;
    for (let i = 1; i < parts.length; i += 1) {
      const m = parts[i].match(/^q\s*=\s*([0-9.]+)$/i);
      if (m) {
        const parsed = Number(m[1]);
        if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1) {
          q = parsed;
        }
      }
    }
    if (coding === 'br') brQ = q;
    else if (coding === 'gzip') gzipQ = q;
    else if (coding === '*') starQ = q;
  }

  const effectiveBr = brQ !== null ? brQ : starQ !== null ? starQ : 0;
  const effectiveGzip = gzipQ !== null ? gzipQ : starQ !== null ? starQ : 0;

  if (effectiveBr <= 0 && effectiveGzip <= 0) return null;
  if (effectiveBr > 0 && effectiveBr >= effectiveGzip) return 'br';
  if (effectiveGzip > 0) return 'gzip';
  return null;
}

function createCompressionMiddleware({ threshold = 1024 } = {}) {
  return function compressionMiddleware(req, res, next) {
    if (req.method === 'HEAD') {
      return next();
    }

    const encoding = negotiateEncoding(req.headers['accept-encoding']);
    if (!encoding) {
      return next();
    }

    const originalWriteHead = res.writeHead.bind(res);
    res.writeHead = function guardedWriteHead(statusCode, ...rest) {
      if (statusCode === 204 || statusCode === 304) {
        res.removeHeader('Content-Encoding');
        res.removeHeader('Content-Length');
      }
      return originalWriteHead(statusCode, ...rest);
    };

    const originalSend = res.send.bind(res);

    res.send = function compressedSend(body) {
      if (
        body === undefined ||
        body === null ||
        res.headersSent ||
        res.statusCode === 204 ||
        res.statusCode === 304 ||
        res.getHeader('Content-Encoding')
      ) {
        return originalSend(body);
      }

      const contentType = String(res.getHeader('Content-Type') || '');
      const isString = typeof body === 'string';
      const isBuffer = Buffer.isBuffer(body);
      if (!isString && !isBuffer) {
        return originalSend(body);
      }
      if (contentType && !COMPRESSIBLE_CONTENT_TYPE.test(contentType)) {
        return originalSend(body);
      }

      const rawBuffer = isBuffer ? body : Buffer.from(body, 'utf8');
      if (rawBuffer.length < threshold) {
        return originalSend(body);
      }

      // Preserve Express's default text/html Content-Type when res.send(string) had no explicit type
      if (isString && !contentType) {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
      }

      const onCompressed = (err, compressed) => {
        if (res.headersSent || res.writableEnded || res.destroyed) return;
        if (err || !compressed || compressed.length >= rawBuffer.length) {
          originalSend(body);
          return;
        }
        res.vary('Accept-Encoding');
        res.setHeader('Content-Encoding', encoding);
        res.setHeader('Content-Length', compressed.length);
        originalSend(compressed);
      };

      if (encoding === 'br') {
        zlib.brotliCompress(
          rawBuffer,
          {
            params: {
              [zlib.constants.BROTLI_PARAM_QUALITY]: 4,
              [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
            },
          },
          onCompressed
        );
      } else {
        zlib.gzip(rawBuffer, { level: 6 }, onCompressed);
      }

      return res;
    };

    return next();
  };
}

module.exports = {
  negotiateEncoding,
  createCompressionMiddleware,
};
