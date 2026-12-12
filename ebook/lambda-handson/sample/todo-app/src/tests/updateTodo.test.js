import { describe, it, expect, beforeEach } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { handler } from '../handlers/updateTodo.js';
import { httpEvent } from './helpers.js';

const ddbMock = mockClient(DynamoDBDocumentClient);
const claims = { sub: 'user-123' };
beforeEach(() => ddbMock.reset());

describe('updateTodo', () => {
  it('存在しない TODO は 404', async () => {
    ddbMock.on(UpdateCommand).rejects(
      new ConditionalCheckFailedException({ message: 'not found', $metadata: {} }),
    );

    const res = await handler(
      httpEvent({ pathParameters: { todoId: 'nope' }, body: { done: true }, claims }), {});

    expect(res.statusCode).toBe(404);
  });

  it('更新後の項目を返す', async () => {
    ddbMock.on(UpdateCommand).resolves({ Attributes: { todoId: 't1', done: true } });

    const res = await handler(
      httpEvent({ pathParameters: { todoId: 't1' }, body: { done: true }, claims }), {});

    expect(res.statusCode).toBe(200);
    const input = ddbMock.commandCalls(UpdateCommand)[0].args[0].input;
    expect(input.UpdateExpression).toContain('#done = :done');
  });
});
