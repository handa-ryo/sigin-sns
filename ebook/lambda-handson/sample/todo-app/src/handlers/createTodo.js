import { randomUUID } from 'node:crypto';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';
import { ddb, TABLE_NAME } from '../lib/db.js';
import { json, parseBody, getUserId, withErrorHandling } from '../lib/http.js';
import { validateCreateInput } from '../lib/validation.js';
import { logger, metrics, MetricUnit } from '../lib/observability.js';

const sqs = new SQSClient({});

export const handler = withErrorHandling(async (event) => {
  const userId = getUserId(event);
  const input = validateCreateInput(parseBody(event));

  const now = new Date().toISOString();
  const item = {
    userId,
    todoId: randomUUID(),
    title: input.title,
    done: false,
    dueDate: input.dueDate,
    createdAt: now,
    updatedAt: now,
  };

  await ddb.send(new PutCommand({ TableName: TABLE_NAME, Item: item }));

  logger.info('TODO を作成しました', { todoId: item.todoId, hasDueDate: !!item.dueDate });
  metrics.addMetric('TodoCreated', MetricUnit.Count, 1);

  await sqs.send(new SendMessageCommand({
    QueueUrl: process.env.QUEUE_URL,
    MessageBody: JSON.stringify({
      type: 'TodoCreated',
      userId,
      todoId: item.todoId,
      title: item.title,
    }),
  }));

  return json(201, item);
});
