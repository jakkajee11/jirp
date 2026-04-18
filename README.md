# Jirp

Your project management tool.

## Prerequisites

- Node.js 20+
- Docker

## Local Development Setup

1. **Clone and install dependencies**

   ```bash
   git clone <repo-url>
   cd jirp
   npm install
   ```

2. **Configure environment**

   ```bash
   cp .env.example .env.local
   ```

   Update `NEXTAUTH_SECRET` with a secure random value.

3. **Start the database**

   ```bash
   npm run db:up
   ```

4. **Run database migrations**

   ```bash
   npm run db:migrate
   ```

5. **Start the development server**

   ```bash
   npm run dev
   ```

   Open [http://localhost:3000](http://localhost:3000) in your browser.

## Available Scripts

| Script             | Description                                  |
| ------------------ | -------------------------------------------- |
| `npm run dev`      | Start Next.js development server             |
| `npm run build`    | Build for production                         |
| `npm run start`    | Start production server                      |
| `npm run lint`     | Run ESLint                                   |
| `npm run format`   | Format code with Prettier                    |
| `npm run format:check` | Check formatting without writing         |
| `npm run typecheck` | Run TypeScript type checking               |
| `npm run db:up`    | Start PostgreSQL via Docker Compose          |
| `npm run db:down`  | Stop PostgreSQL                              |
| `npm run db:migrate` | Run Prisma migrations (dev)              |
| `npm run db:deploy` | Run Prisma migrations (production)          |
| `npm run db:generate` | Regenerate Prisma client                |
| `npm run db:studio` | Open Prisma Studio                         |

## One-time Husky Setup

After cloning the repo and running `npm install`, Husky is automatically initialized via the `prepare` script. If pre-commit hooks are not running, initialize manually:

```bash
npm run prepare
```

This sets up Git hooks that run ESLint and Prettier on staged files before each commit.
