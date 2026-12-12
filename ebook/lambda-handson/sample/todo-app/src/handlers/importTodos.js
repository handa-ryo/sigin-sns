import { createHash } from 'node:crypto';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { BatchWriteCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, TABLE_NAME } from '../lib/db.js';
import { validateCreateInput } from '../lib/validation.js';

const s3 = new S3Client({});
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// "title,dueDate" 形式の簡易 CSV パーサー（タイトル内のカンマは非対応）
export const parseCsv = (text) =>
  text
    .split(/\r?\n/)
    .map((line, index) => ({ line: line.trim(), lineNo: index + 1 }))
    .filter(({ line }) => line !== '' && !line.startsWith('title,'))
    .map(({ line, lineNo }) => {
      const [title, dueDate] = line.split(',').map((v) => v.trim());
      return { lineNo, title, dueDate: dueDate || undefined };
    });

// BatchWrite は 1 回 25 件まで。処理されなかった項目はリトライする
const batchPut = async (items) => {
  for (let i = 0; i < items.length; i += 25) {
    let requests = items.slice(i, i + 25).map((Item) => ({ PutRequest: { Item } }));
    for (let attempt = 0; requests.length > 0; attempt++) {
      if (attempt > 5) throw new Error('BatchWrite の再試行回数を超えました');
      if (attempt > 0) await sleep(2 ** attempt * 50);
      const res = await ddb.send(new BatchWriteCommand({
        RequestItems: { [TABLE_NAME]: requests },
      }));
      requests = res.UnprocessedItems?.[TABLE_NAME] ?? [];
    }
  }
};

export const handler = async (event) => {
  for (const record of event.Records) {
    const bucket = record.s3.bucket.name;
    // イベント内のキーは URL エンコードされている
    const key = decodeURIComponent(record.s3.object.key.replace(/\+/g, ' '));
    const [, userId] = key.split('/'); // imports/<userId>/<file>.csv

    const obj = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    const text = await obj.Body.transformToString('utf-8');

    const now = new Date().toISOString();
    const items = [];
    const skipped = [];
    for (const row of parseCsv(text)) {
      try {
        const input = validateCreateInput(row);
        const todoId = createHash('sha256')
          .update(`${key}#${row.lineNo}`).digest('hex').slice(0, 32);
        items.push({
          userId, todoId, title: input.title, done: false,
          dueDate: input.dueDate, createdAt: now, updatedAt: now,
        });
      } catch {
        skipped.push(row.lineNo);
      }
    }

    await batchPut(items);
    console.log(JSON.stringify({ key, imported: items.length, skippedLines: skipped }));
  }
};
