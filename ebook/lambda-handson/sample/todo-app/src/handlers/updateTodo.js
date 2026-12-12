import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { ddb, TABLE_NAME } from '../lib/db.js';
import { HttpError, json, parseBody, getUserId, withErrorHandling } from '../lib/http.js';
import { validateUpdateInput } from '../lib/validation.js';

export const handler = withErrorHandling(async (event) => {
  const userId = getUserId(event);
  const { todoId } = event.pathParameters;
  const input = validateUpdateInput(parseBody(event));

  const names = { '#updatedAt': 'updatedAt' };
  const values = { ':updatedAt': new Date().toISOString() };
  const sets = ['#updatedAt = :updatedAt'];
  for (const [key, value] of Object.entries(input)) {
    names[`#${key}`] = key;
    values[`:${key}`] = value;
    sets.push(`#${key} = :${key}`);
  }

  try {
    const result = await ddb.send(new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { userId, todoId },
      UpdateExpression: `SET ${sets.join(', ')}`,
      ConditionExpression: 'attribute_exists(todoId)',
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
      ReturnValues: 'ALL_NEW',
    }));
    return json(200, result.Attributes);
  } catch (err) {
    if (err instanceof ConditionalCheckFailedException) {
      throw new HttpError(404, 'TODO が見つかりません');
    }
    throw err;
  }
});
