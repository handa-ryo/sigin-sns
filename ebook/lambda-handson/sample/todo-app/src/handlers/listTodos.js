import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, TABLE_NAME } from '../lib/db.js';
import { json, getUserId, withErrorHandling } from '../lib/http.js';

export const handler = withErrorHandling(async (event) => {
  const userId = getUserId(event);

  const result = await ddb.send(new QueryCommand({
    TableName: TABLE_NAME,
    KeyConditionExpression: 'userId = :u',
    ExpressionAttributeValues: { ':u': userId },
  }));

  const items = (result.Items ?? []).sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt));
  return json(200, { items });
});
