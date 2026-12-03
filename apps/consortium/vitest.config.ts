import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: 'consortium',
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
