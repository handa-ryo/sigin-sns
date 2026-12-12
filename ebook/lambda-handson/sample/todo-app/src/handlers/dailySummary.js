import { ScanCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, TABLE_NAME } from '../lib/db.js';

// 日本時間の今日の日付（YYYY-MM-DD）
const todayInTokyo = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date());

export const handler = async () => {
  const today = todayInTokyo();
  const overdueByUser = {};
  let lastKey;

  do {
    const res = await ddb.send(new ScanCommand({
      TableName: TABLE_NAME,
      FilterExpression: '#done = :false AND dueDate < :today',
      ExpressionAttributeNames: { '#done': 'done' },
      ExpressionAttributeValues: { ':false': false, ':today': today },
      ExclusiveStartKey: lastKey,
    }));
    for (const item of res.Items ?? []) {
      overdueByUser[item.userId] = (overdueByUser[item.userId] ?? 0) + 1;
    }
    lastKey = res.LastEvaluatedKey;
  } while (lastKey);

  const summary = { date: today, users: Object.keys(overdueByUser).length, overdueByUser };
  console.log(JSON.stringify(summary));
  return summary;
};
