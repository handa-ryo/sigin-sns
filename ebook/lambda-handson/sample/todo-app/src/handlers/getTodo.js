import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, TABLE_NAME } from '../lib/db.js';
import { HttpError, json, getUserId, withErrorHandling } from '../lib/http.js';

export const handler = withErrorHandling(async (event) => {
  const userId = getUserId(event);
  const { todoId } = event.pathParameters;

  const result = await ddb.send(new GetCommand({
    TableName: TABLE_NAME,
    Key: { userId, todoId },
  }));

  if (!result.Item) throw new HttpError(404, 'TODO が見つかりません');
  return json(200, result.Item);
});
