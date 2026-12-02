/**
 * Zero-dependency HTTP Response Compression Middleware (Brotli & Gzip via node:zlib)
 * Compresses compressible JSON/text API payloads >= threshold (default 1024 bytes)
 * when the API is accessed directly (without an upstream Nginx proxy).
 */
const zlib = require('node:zlib');

const COMPRESSIBLE_CONTENT_TYPE = /^(text\/|application\/(json|javascript|xml|xhtml\+xml)|image\/svg\+xml)/i;

function createCompressionMiddleware({ threshold = 1024 } = {}) {
  return function compressionMiddleware(req, res, next) {
    if (req.method === 'HEAD') {
      return next();
    }

    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    const encoding = /\bbr\b/i.test(acceptEncoding)
      ? 'br'
      : /\bgzip\b/i.test(acceptEncoding)
      ? 'gzip'
      : null;

    if (!encoding) {
      return next();
    }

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

      try {
        const compressed =
          encoding === 'br'
            ? zlib.brotliCompressSync(rawBuffer, {
                params: {
                  [zlib.constants.BROTLI_PARAM_QUALITY]: 4,
                  [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
                },
              })
            : zlib.gzipSync(rawBuffer, { level: 6 });

        if (compressed.length >= rawBuffer.length) {
          return originalSend(body);
        }

        res.vary('Accept-Encoding');
        res.setHeader('Content-Encoding', encoding);
        res.setHeader('Content-Length', compressed.length);
        return originalSend(compressed);
      } catch {
        return originalSend(body);
      }
    };

    return next();
  };
}

module.exports = {
  createCompressionMiddleware,
};
