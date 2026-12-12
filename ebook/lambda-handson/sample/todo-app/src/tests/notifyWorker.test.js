import { describe, it, expect } from 'vitest';
import { handler } from '../handlers/notifyWorker.js';

describe('notifyWorker', () => {
  it('失敗したメッセージだけを batchItemFailures に入れる', async () => {
    const record = (id, title) => ({ messageId: id, body: JSON.stringify({ userId: 'u', title }) });
    const res = await handler({ Records: [record('1', 'OK'), record('2', 'FAIL'), record('3', 'OK')] });
    expect(res).toEqual({ batchItemFailures: [{ itemIdentifier: '2' }] });
  });
});
