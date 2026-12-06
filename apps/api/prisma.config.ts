import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    // Empty during `prisma generate` in CI/Docker builds, where no database is needed.
    url: process.env.DATABASE_URL ?? '',
  },
});
