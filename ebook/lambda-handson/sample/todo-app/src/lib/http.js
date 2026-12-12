import { logger, metrics } from './observability.js';

export class HttpError extends Error {
  constructor(statusCode, message, details) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
  }
}

export const json = (statusCode, body) => ({
  statusCode,
  headers: { 'content-type': 'application/json' },
  body: body === undefined ? '' : JSON.stringify(body),
});

export const parseBody = (event) => {
  if (!event.body) return {};
  const raw = event.isBase64Encoded
    ? Buffer.from(event.body, 'base64').toString('utf8')
    : event.body;
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'リクエストボディが不正な JSON です');
  }
};

export const getUserId = (event) => {
  const sub = event.requestContext?.authorizer?.jwt?.claims?.sub;
  if (!sub) {
    throw new HttpError(401, 'Unauthorized');
  }
  return sub;
};

export const withErrorHandling = (fn) => async (event, context) => {
  logger.addContext(context);
  try {
    return await fn(event, context);
  } catch (err) {
    if (err instanceof HttpError) {
      logger.warn('Client error', { statusCode: err.statusCode, reason: err.message });
      return json(err.statusCode, { message: err.message, details: err.details });
    }
    logger.error('Unhandled error', err);
    return json(500, { message: 'Internal Server Error' });
  } finally {
    metrics.publishStoredMetrics();
  }
};
