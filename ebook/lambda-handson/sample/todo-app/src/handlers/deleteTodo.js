import { DeleteCommand } from '@aws-sdk/lib-dynamodb';
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { ddb, TABLE_NAME } from '../lib/db.js';
import { HttpError, json, getUserId, withErrorHandling } from '../lib/http.js';

export const handler = withErrorHandling(async (event) => {
  const userId = getUserId(event);
  const { todoId } = event.pathParameters;

  try {
    await ddb.send(new DeleteCommand({
      TableName: TABLE_NAME,
      Key: { userId, todoId },
      ConditionExpression: 'attribute_exists(todoId)',
    }));
  } catch (err) {
    if (err instanceof ConditionalCheckFailedException) {
      throw new HttpError(404, 'TODO が見つかりません');
    }
    throw err;
  }
  return json(204);
});
