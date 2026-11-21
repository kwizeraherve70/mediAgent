import { afterAll } from 'vitest';

import { testPrisma } from '../helpers';

afterAll(async () => {
  await testPrisma.$disconnect();
});
