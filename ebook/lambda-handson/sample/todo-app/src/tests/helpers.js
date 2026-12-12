export const httpEvent = ({ body, pathParameters, claims } = {}) => ({
  version: '2.0',
  body: body === undefined ? undefined : JSON.stringify(body),
  isBase64Encoded: false,
  pathParameters,
  requestContext: {
    http: { method: 'GET' },
    authorizer: claims ? { jwt: { claims } } : undefined,
  },
});
