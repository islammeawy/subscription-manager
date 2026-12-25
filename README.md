# SubDub — Subscription Tracker API

SubDub is a Node.js REST API for tracking recurring subscriptions, renewal dates, account ownership, and renewal reminders. It provides JWT-based account access, owner/admin authorization, MongoDB persistence, Redis cache-aside reads, and an Upstash Workflow integration that schedules reminder emails.

The repository is intended as a backend engineering portfolio project. It demonstrates schema validation and lifecycle logic, middleware composition, role-based access control, cache behavior, external-service integration, container configuration, and HTTP integration testing.

## Key Features

### Implemented

- User registration and login with bcrypt password hashing and JWT issuance.
- Email-or-username login, Bearer/raw `Authorization`, `x-auth-token`, and `token` cookie authentication.
- Owner-or-admin access checks for user profiles and subscription records.
- Admin-only user listing and role management, including sole-administrator demotion protection.
- Subscription create, read, update, cancellation, and status/lifecycle views.
- Upcoming, active, expired, and canceled subscription queries with pagination and bounded limits.
- Mongoose validation for subscription fields, renewal dates, categories, currencies, payment methods, and ObjectId ownership.
- Automatic renewal-date calculation for monthly or yearly subscriptions.
- Redis cache-aside reads with a 300-second TTL and cache invalidation after mutations.
- Upstash Redis REST support in production and local TCP Redis support in development.
- Upstash Workflow reminder scheduling at 7, 5, 2, and 1 days before renewal.
- Resend email delivery for reminder templates.
- Arcjet shield, bot detection, and token-bucket rate limiting.
- Health and database-readiness endpoints, Docker support, and Swagger UI.

### Partial or Integration-dependent

- Durable workflows depend on valid Upstash/QStash credentials and a reachable public webhook URL.
- Email reminders depend on a valid Resend API key and sender configuration.
- Workflow trigger failures are logged and do not roll back successful subscription creation.
- The workflow secret/signature middleware is implemented, but the signature is ultimately verified by the Upstash `serve` handler rather than by this middleware itself.
- Redis is an optional cache: cache failures fall back to MongoDB.
- Arcjet enforcement depends on a valid external Arcjet key.
- The Swagger document is incomplete relative to the complete route table.

## Architecture

```mermaid
flowchart LR
    Client["HTTP Client"]
    App["Express App"]
    Arcjet["Arcjet Middleware"]
    Auth["JWT / RBAC Middleware"]
    Controllers["Route Controllers"]
    Redis["Redis Cache<br/>Upstash REST or TCP"]
    MongoDB["MongoDB<br/>Mongoose"]
    Workflow["Upstash Workflow<br/>QStash"]
    Resend["Resend Email API"]

    Client --> App
    App --> Arcjet
    Arcjet --> Auth
    Auth --> Controllers
    Controllers <-->|"300-second cache-aside reads"| Redis
    Controllers <--> MongoDB
    Controllers -->|"trigger after subscription creation"| Workflow
    Workflow -->|"signed webhook"| App
    Workflow -->|"send reminder"| Resend
```

### Request Flow

1. `server.js` validates `PORT`, opens the HTTP listener, and attempts a MongoDB connection.
2. `app.js` mounts JSON/cookie parsers, Arcjet middleware, versioned routers, Swagger, and centralized error handling.
3. Protected routes use `authorize`, then optional `authorizeAdmin` or controller-level owner checks.
4. Subscription and user reads may return cached JSON; cache misses query Mongoose and populate the cache.
5. Mutations invalidate known user, subscription, and aggregate cache keys.
6. Subscription creation attempts to trigger an Upstash Workflow for the new subscription.
7. The workflow handler loads the subscription and owner, sleeps until reminder dates, sends Resend email, or marks overdue active subscriptions as expired.

### Core Modules

| Module | Responsibility |
|---|---|
| `app.js` | Express composition, probes, middleware, route mounts, Swagger, and error middleware |
| `server.js` | Port validation, startup, MongoDB connection, HTTP listen, and graceful shutdown |
| `routes/` | Public/protected route definitions |
| `controllers/` | HTTP orchestration, authorization decisions, persistence, caching, and workflow triggers |
| `models/` | Mongoose schemas, field constraints, password hashing, renewal-date logic, and indexes |
| `middleware/` | JWT/RBAC, Arcjet, workflow authentication, and centralized error mapping |
| `config/` | Environment loading, Redis clients, Arcjet rules, and Upstash Workflow client |
| `utils/` | Email validation, Resend delivery, and HTML reminder templates |
| `tests/` | In-memory MongoDB unit and Supertest integration coverage |

## Technology Stack

| Area | Technology |
|---|---|
| Runtime | Node.js 22 ES modules |
| HTTP | Express |
| Persistence | MongoDB, Mongoose |
| Authentication | JSON Web Tokens, bcryptjs |
| Cache | `@upstash/redis` REST or `redis` TCP |
| Workflows | `@upstash/workflow` and QStash |
| Email | Resend |
| Security | Arcjet Shield, bot detection, token-bucket rate limiting |
| API Documentation | Swagger UI and OpenAPI 3 |
| Testing | Vitest, Supertest, `mongodb-memory-server` |
| Tooling | ESLint 10, Nodemon |
| Containers | Docker and Docker Compose |

Notable dependencies that are present but are not part of the active reminder or HTTP flow: `nodemailer` has a configured Gmail SMTP transporter, but reminder delivery currently uses Resend. `morgan` is installed but is not mounted in `app.js`.

## Database Design

```mermaid
erDiagram
    USER ||--o{ SUBSCRIPTION : owns

    USER {
        ObjectId _id PK
        string username UK
        string email UK
        string password
        string role
        date createdAt
        date updatedAt
    }

    SUBSCRIPTION {
        ObjectId _id PK
        ObjectId user FK
        string name
        number price
        string currency
        number duration
        string status
        string frequency
        string category
        string paymentMethod
        date startDate
        date renewalDate
        date createdAt
        date updatedAt
    }
```

- `User.username` and `User.email` have unique indexes.
- `Subscription.user` is a required `ObjectId` reference to `User` and has an explicit index.
- Mongoose timestamps maintain `createdAt` and `updatedAt`.
- `price` is bounded to `0–100`, `duration` starts at 1 month, and `name` is 2–100 characters.
- Supported status values are `active`, `inactive`, `expired`, and `canceled`.
- Supported frequencies are `monthly` and `yearly`.
- The model does not currently define compound indexes for status/renewal-date filtering.

## API Overview

The application serves Swagger UI at [`/api-docs`](/api-docs). Both singular and plural user/subscription prefixes are mounted:

- `/api/v1/auth`
- `/api/v1/user` and `/api/v1/users`
- `/api/v1/subscription` and `/api/v1/subscriptions`
- `/api/v1/workflow`

Protected routes accept `Authorization: Bearer <JWT>`, `x-auth-token: <JWT>`, or an HTTP cookie named `token`.

| Domain | Method | Endpoint | Access |
|---|---|---|---|
| Operational | `GET` | `/health` | Public |
| Operational | `GET` | `/ready` | Public |
| Auth | `POST` | `/api/v1/auth/register` | Public |
| Auth | `POST` | `/api/v1/auth/login` | Public |
| Auth | `POST` | `/api/v1/auth/logout` | Public |
| Users | `GET` | `/api/v1/users` | Admin |
| Users | `GET` | `/api/v1/users/:id` | Owner or admin |
| Users | `GET` | `/api/v1/users/:id/subscriptions` | Owner or admin |
| Users | `PATCH` | `/api/v1/users/:id/role` | Admin |
| Subscriptions | `GET` | `/api/v1/subscriptions` | Authenticated |
| Subscriptions | `POST` | `/api/v1/subscriptions` | Authenticated |
| Subscriptions | `GET` | `/api/v1/subscriptions/:id` | Owner or admin |
| Subscriptions | `PUT` | `/api/v1/subscriptions/:id` | Owner or admin |
| Subscriptions | `PATCH` | `/api/v1/subscriptions/:id/cancel` | Owner or admin |
| Subscriptions | `GET` | `/api/v1/subscriptions/user/:id` | Owner or admin |
| Subscriptions | `GET` | `/api/v1/subscriptions/upcoming-renewals?days=30&page=1&limit=20` | Authenticated |
| Subscriptions | `GET` | `/api/v1/subscriptions/active?page=1&limit=20` | Authenticated |
| Subscriptions | `GET` | `/api/v1/subscriptions/expired?page=1&limit=20` | Authenticated |
| Subscriptions | `GET` | `/api/v1/subscriptions/canceled?page=1&limit=20` | Authenticated |
| Subscriptions | `GET` | `/api/v1/subscriptions/admin/all` | Admin |
| Workflow | `POST` | `/api/v1/workflow/subscription/reminders` | QStash signature or workflow secret |

### Example: Register

```http
POST /api/v1/auth/register
Content-Type: application/json

{
  "username": "alice",
  "email": "alice@example.com",
  "password": "Password123!"
}
```

```json
{
  "success": true,
  "message": "User registered successfully",
  "data": {
    "user": {
      "_id": "<mongodb-object-id>",
      "username": "alice",
      "email": "alice@example.com",
      "role": "user"
    },
    "token": "<jwt>"
  }
}
```

Registration ignores a `role` field sent in the body and relies on the Mongoose default of `user`.

### Example: Create Subscription

```http
POST /api/v1/subscriptions
Authorization: Bearer <jwt>
Content-Type: application/json

{
  "name": "Netflix",
  "price": 15.99,
  "currency": "USD",
  "duration": 1,
  "frequency": "monthly",
  "category": "entertainment",
  "paymentMethod": "credit_card",
  "startDate": "2026-12-26T00:00:00.000Z"
}
```

The response includes the created subscription and workflow-run identifiers when available. If the workflow trigger fails, the controller logs the error, returns `201`, and uses the subscription ID as a fallback identifier.

## Getting Started

### Prerequisites

- Node.js 22
- npm
- MongoDB
- Redis for local cache testing
- Optional: Upstash Workflow/QStash, Resend, and Arcjet accounts

### Local Setup

```bash
npm install
cp .env.example .env.development.local
npm run dev
```

The default development port is `10000`. Docker Compose publishes the app on port `5500`.

Environment files are selected as `.env.<NODE_ENV>.local`, where the default environment name is `development`.

```env
NODE_ENV=development
PORT=10000
SERVER_URL=http://localhost:10000

DATABASE_URL=mongodb://localhost:27017/subscription-tracker
JWT_SECRET=<local-development-secret>
JWT_EXPIRES_IN=1d

REDIS_URL=redis://localhost:6379
UPSTASH_REDIS_REST_URL=
UPSTASH_REDIS_REST_TOKEN=

ARCJET_KEY=
RESEND_API_KEY=
RESEND_FROM=onboarding@resend.dev

QSTASH_URL=
QSTASH_TOKEN=
QSTASH_CURRENT_SIGNING_KEY=
QSTASH_NEXT_SIGNING_KEY=
WORKFLOW_SECRET=
```

Do not commit real secrets. `.env.example` documents the environment variables used by the repository.

In production, startup requires `DATABASE_URL`, `JWT_SECRET`, `ARCJET_KEY`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, and `RESEND_API_KEY`. Workflow credentials are not part of that fail-fast list, although they are required for reminder automation to operate.

### Commands

```bash
npm run dev       # Development server with Nodemon
npm start         # Production-mode server entry point
npm test          # Vitest unit and integration suite
npm run test:watch
npx eslint .
npm run create-admin -- --email admin@example.com --username admin --password <password>
npm run create-admin -- --promote --email user@example.com
```

The admin script creates or promotes an account directly in MongoDB. Creating a new admin requires email, username, and a password of at least six characters.

### Docker

The Compose file starts Redis 7 and the API container:

```bash
docker compose up --build
```

Redis is healthchecked before the app container starts. The repository Dockerfile:

- uses `node:22-alpine`
- installs production dependencies
- copies application source and documentation
- runs as the `node` user
- enables Node system CAs
- exposes port `10000`

The Compose app publishes port `5500` and sets `NODE_ENV=development`. It also explicitly sets `DATABASE_URL` to an empty value and depends on `.env.development.local`, so Compose alone does not provide a complete MongoDB-backed deployment. Supply a reachable MongoDB URL through the environment file or another deployment configuration.

## Engineering Decisions

### Cache-Aside with Graceful Degradation

Controllers check Redis before querying MongoDB. Redis values are JSON-serialized and expire after 300 seconds. Cache read/set/delete failures are caught and converted into misses or no-op outcomes, keeping MongoDB as the source of truth.

Trade-off: manually maintained cache keys are simple and predictable at this scale, but future write paths require explicit invalidation discipline. The implementation has no cache stampede protection or metrics.

### Stateless JWTs and Reloaded Users

JWT verification is followed by a database lookup of the user, so deleted or invalidated accounts cannot continue through the middleware simply by presenting a previously signed token. Logout clears a cookie but does not revoke a token held by a client.

### Owner/Admin Authorization

The middleware establishes authentication and admin role. Individual subscription and profile controllers enforce owner-or-admin access. The role update endpoint also counts remaining administrators before allowing self-demotion.

### Mongoose Lifecycle Logic

The subscription schema calculates a renewal date when omitted and can mark active overdue records as expired on `save`. This keeps common lifecycle behavior close to the data model.

Trade-off: `findByIdAndUpdate()` bypasses Mongoose `pre("save")` hooks, so changing `startDate` or `frequency` through the update endpoint does not automatically recalculate an existing renewal date.

### Workflow Trigger with Fallback Response

Subscription creation persists first and then attempts to trigger the workflow. Trigger errors are deliberately not allowed to turn a successful database write into a failed API operation.

Trade-off: this improves availability, but it does not provide delivery guarantees or an outbox-style transactional workflow record.

### Controller-Level Orchestration

The route/controller/model structure keeps the project understandable without adding repositories or a service layer. Controllers currently combine transport handling, authorization checks, MongoDB queries, cache logic, and external integration.

Trade-off: this is appropriate for the current scope, but adding more domains would benefit from extracting service/repository boundaries.

## Security and Reliability

Implemented controls include:

- bcrypt password hashing with 10 salt rounds.
- Hidden password fields and password removal from JSON responses.
- JWT verification and database lookup of the authenticated user.
- Public registration does not accept an administrative role.
- Owner-or-admin checks for sensitive profile and subscription operations.
- Sole-admin demotion protection.
- Mongoose enum, required-field, length, numeric-bound, date, and ObjectId validation.
- Arcjet live Shield, bot detection, and token-bucket middleware.
- Localhost Arcjet bypass only outside production.
- Workflow shared-secret validation and QStash-signature-header gating.
- Cache exceptions are isolated from database reads.
- MongoDB connection timeouts and a bounded connection pool.
- Liveness/readiness probes.
- Graceful shutdown for `SIGTERM` and `SIGINT`.

Current reliability limitations include no refresh-token or revocation store, no password strength policy or account lockout, no centralized structured logging, no retries around external workflow/email failures, no transaction/outbox pattern, and no application metrics or tracing.

## Testing and Quality

The test configuration runs six test files serially with `mongodb-memory-server` 7.0.14 and clears `User` and `Subscription` collections before each test.

The suite currently verifies:

- Registration, duplicate email, invalid email, login, wrong password, and JWT authorization.
- Subscription creation, list, read, update, cancellation, validation, and cross-user denial.
- User self-profile access and cross-user profile denial.
- Password hashing and the default user role.
- Automatic renewal-date creation and future-renewal status.
- Email syntax validation.

The suite does not currently cover Redis fallback, cache invalidation, Arcjet decisions, workflow scheduling/signatures, Resend delivery, pagination boundaries, graceful shutdown, or role-management success paths. No coverage report or coverage threshold is configured.

Validation commands:

```bash
npm test
npx eslint .
docker compose config
```

At this README revision, the local test suite passed with 6 test files and 23 tests. ESLint completed without diagnostics. `docker compose config` successfully rendered the Compose configuration.

## Limitations and Future Work

- The project is a CRUD and reminder backend, not a complete billing or payment system.
- It does not create recurring billing transactions or integrate with a payment provider.
- `findByIdAndUpdate()` bypasses renewal-date recalculation from `pre("save")`.
- The workflow trigger is best-effort and is not transactional.
- External workflows and emails are not covered by automated integration tests.
- OpenAPI 3 coverage does not describe every implemented route or response shape.
- No CI/CD workflow, deployment manifest, metrics endpoint, structured logger, or coverage gate is present.
- No license file has been established in the repository.

Meaningful next steps would be extracting subscription/user services, adding compound MongoDB indexes, making workflow delivery transactional or retryable, escaping email template values, documenting and testing every route, and adding CI for tests, lint, Docker builds, and migration/configuration checks.

## Project Structure

```text
subscription-tracker/
├── app.js
├── server.js
├── Dockerfile
├── docker-compose.yaml
├── package.json
├── vitest.config.js
├── eslint.config.js
├── .env.example
├── config/
│   ├── arcjet.js
│   ├── env.js
│   ├── nodemailer.js
│   ├── redis.js
│   └── upstash.js
├── controllers/
├── database/
├── docs/
│   └── openapi.json
├── middleware/
├── models/
├── routes/
├── scripts/
├── tests/
│   ├── setup.js
│   ├── integration/
│   └── unit/
└── utils/
```
