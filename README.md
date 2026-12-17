# NAVIA — Intelligent Universal Navigation & Environmental Awareness Platform

NAVIA is a full-stack navigation, hybrid positioning, computer vision, and testing governance platform built for **blind and visually impaired travelers**, **drivers**, and **pedestrians**.

## Architecture

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Leaflet (OpenStreetMap + offline vector corridor fallback), Web Speech API, Web Vibration API, IndexedDB offline storage.
- **Backend**: Node.js, Express, TypeScript (`tsx server.ts`), Zod input validation, sliding-window rate limiting, `@google/genai` Interactions API for server-side NAVIA VISION frame analysis.
- **Database**: PostgreSQL with Drizzle ORM (`src/db/schema.ts`), UUID primary keys, geospatial/lookup indexes, and server-side RBAC audit logging.
- **Authentication**: Firebase Authentication (Google Sign-In, Email/Password, Password Recovery) verified server-side via `firebase-admin`.

## Quick Start

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and configure your environment secrets:
   - `GEMINI_API_KEY`
   - `APP_URL`
   - `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD`
3. Push the PostgreSQL schema:
   ```bash
   npx drizzle-kit push --config=src/db/drizzle.config.ts
   ```
4. Run development or production server:
   ```bash
   npm run dev
   # or build & start
   npm run build && npm start
   ```
5. Run core positioning & risk engine unit tests:
   ```bash
   npx tsx --test src/shared/engines.test.ts
   ```
