import { describe, it, expect, beforeEach } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { DynamoDBDocumentClient, BatchWriteCommand } from '@aws-sdk/lib-dynamodb';
import { handler, parseCsv } from '../handlers/importTodos.js';

const s3Mock = mockClient(S3Client);
const ddbMock = mockClient(DynamoDBDocumentClient);
beforeEach(() => { s3Mock.reset(); ddbMock.reset(); });

const csv = 'title,dueDate\n企画書を書く,2026-12-15\n大掃除,\n,2026-12-31\n';

describe('importTodos', () => {
  it('parseCsv はヘッダーと空行を除く', () => {
    expect(parseCsv(csv)).toHaveLength(3);
  });

  it('有効な行だけを登録し、同じファイルなら同じ todoId になる', async () => {
    s3Mock.on(GetObjectCommand).resolves({
      Body: { transformToString: async () => csv },
    });
    ddbMock.on(BatchWriteCommand).resolves({ UnprocessedItems: {} });
    const event = { Records: [{ s3: { bucket: { name: 'b' }, object: { key: 'imports/user-1/a.csv' } } }] };

    await handler(event);
    await handler(event);

    const calls = ddbMock.commandCalls(BatchWriteCommand);
    const first = calls[0].args[0].input.RequestItems['test-table'];
    const second = calls[1].args[0].input.RequestItems['test-table'];
    expect(first).toHaveLength(2);
    expect(first[0].PutRequest.Item.userId).toBe('user-1');
    expect(first.map((r) => r.PutRequest.Item.todoId))
      .toEqual(second.map((r) => r.PutRequest.Item.todoId));
  });
});
