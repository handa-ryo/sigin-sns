import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    env: {
      TABLE_NAME: 'test-table',
      QUEUE_URL: 'https://sqs.ap-northeast-1.amazonaws.com/123456789012/test-queue',
      POWERTOOLS_DEV: 'false',
    },
  },
});
