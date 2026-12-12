import { randomUUID } from 'node:crypto';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { json, getUserId, withErrorHandling } from '../lib/http.js';

const s3 = new S3Client({});

export const handler = withErrorHandling(async (event) => {
  const userId = getUserId(event);
  const key = `imports/${userId}/${randomUUID()}.csv`;

  const uploadUrl = await getSignedUrl(
    s3,
    new PutObjectCommand({
      Bucket: process.env.IMPORT_BUCKET,
      Key: key,
      ContentType: 'text/csv',
    }),
    { expiresIn: 300 }, // 5 分間だけ有効
  );

  return json(200, { uploadUrl, key });
});
