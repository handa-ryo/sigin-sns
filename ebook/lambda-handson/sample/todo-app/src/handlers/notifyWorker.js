const sendNotification = async (message) => {
  // 実際にはメール送信（SES）や Slack への投稿などを行う
  if (message.title.includes('FAIL')) {
    throw new Error('通知先でエラーが発生しました（デモ用）');
  }
  console.log(`通知: ${message.userId} さんが「${message.title}」を作成しました`);
};

export const handler = async (event) => {
  const batchItemFailures = [];

  for (const record of event.Records) {
    try {
      const message = JSON.parse(record.body);
      await sendNotification(message);
    } catch (err) {
      console.error('通知に失敗', { messageId: record.messageId, error: err.message });
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }

  // ここに含めたメッセージだけがキューに戻され、再処理される
  return { batchItemFailures };
};
