import { describe, it, expect, beforeEach } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';
import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';
import { handler } from '../handlers/createTodo.js';
import { httpEvent } from './helpers.js';

const ddbMock = mockClient(DynamoDBDocumentClient);
const sqsMock = mockClient(SQSClient);
const claims = { sub: 'user-123' };

beforeEach(() => {
  ddbMock.reset();
  sqsMock.reset();
});

describe('createTodo', () => {
  it('TODO を保存して 201 を返し、通知キューに送信する', async () => {
    ddbMock.on(PutCommand).resolves({});
    sqsMock.on(SendMessageCommand).resolves({});

    const res = await handler(httpEvent({ body: { title: 'テストを書く' }, claims }), {});

    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.body);
    expect(body.title).toBe('テストを書く');
    expect(body.userId).toBe('user-123');
    expect(body.done).toBe(false);

    const calls = ddbMock.commandCalls(PutCommand);
    expect(calls).toHaveLength(1);
    expect(calls[0].args[0].input.TableName).toBe('test-table');
    expect(sqsMock.commandCalls(SendMessageCommand)).toHaveLength(1);
  });

  it('不正な JSON なら 400 を返し、DynamoDB は呼ばない', async () => {
    const event = httpEvent({ claims });
    event.body = '{ invalid';

    const res = await handler(event, {});

    expect(res.statusCode).toBe(400);
    expect(ddbMock.commandCalls(PutCommand)).toHaveLength(0);
  });

  it('DynamoDB のエラーは 500 に変換される', async () => {
    ddbMock.on(PutCommand).rejects(new Error('boom'));

    const res = await handler(httpEvent({ body: { title: 'x' }, claims }), {});

    expect(res.statusCode).toBe(500);
    expect(JSON.parse(res.body).message).toBe('Internal Server Error');
  });

  it('認証情報がなければ 401', async () => {
    const res = await handler(httpEvent({ body: { title: 'x' } }), {});
    expect(res.statusCode).toBe(401);
  });
});
