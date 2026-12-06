# SubDub — Subscription Tracker API

> **A production-grade, event-driven RESTful backend** built with Node.js (ESM), Express, MongoDB, Redis, Arcjet, and Upstash QStash Workflows — engineered with defense-in-depth security, durable serverless scheduling, dual-mode caching, and cloud-native observability.

[![Node.js](https://img.shields.io/badge/Node.js-22%20LTS%20(ESM)-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Express](https://img.shields.io/badge/Express-4.x-000000?logo=express&logoColor=white)](https://expressjs.com/)
[![MongoDB](https://img.shields.io/badge/MongoDB-Mongoose%209-47A248?logo=mongodb&logoColor=white)](https://mongoosejs.com/)
[![Redis](https://img.shields.io/badge/Redis-Upstash%20%2B%20TCP-DC382D?logo=redis&logoColor=white)](https://redis.io/)
[![Upstash Workflow](https://img.shields.io/badge/Upstash-Durable%20Workflows-00E9A3?logo=upstash&logoColor=black)](https://upstash.com/)
[![Arcjet](https://img.shields.io/badge/Arcjet-WAF%20%26%20Rate%20Limit-5C4EE5)](https://arcjet.com/)
[![Vitest](https://img.shields.io/badge/Tested%20with-Vitest%20%26%20Supertest-6E9F18?logo=vitest&logoColor=white)](https://vitest.dev/)
[![Docker](https://img.shields.io/badge/Docker-Alpine%20Non--Root-2496ED?logo=docker&logoColor=white)](https://www.docker.com/)

---

## Why This Project Stands Out (Engineering Highlights)

This repository is designed as a **production-ready backend microservice** rather than a CRUD demo. Every layer addresses real-world distributed systems, security, and operational concerns:

| Engineering Pillar | Implementation in Codebase |
| :--- | :--- |
| **Edge Security & Abuse Prevention** | **Arcjet** middleware (`config/arcjet.js`) enforces live WAF Shield protection, automated bot detection (`CATEGORY:SEARCH_ENGINE` allowlist), and IP-based **token bucket rate limiting** (`5` tokens / `10s`, capacity `10`) with dev localhost bypass. |
| **Durable Serverless Workflows** | **Upstash Workflow + QStash** (`controllers/workflow.controllers.js`) executes non-blocking, multi-stage sleep-until jobs that dispatch renewal email reminders **7, 5, 2, and 1 days** before expiration and auto-transition overdue subscriptions to `expired`. |
| **Dual-Mode Cache-Aside Layer** | Unified `cache` abstraction (`config/redis.js`) seamlessly switches between **Upstash Redis REST** (serverless/production) and **local TCP Redis** (Docker/dev), with 300s TTLs, mutation invalidation, and **graceful degradation** to MongoDB if Redis is offline. |
| **Zero-Trust Auth & RBAC** | Stateless **JWT** (`Authorization: Bearer`, `x-auth-token`, or HTTP-only `token` cookie), `bcryptjs` salted hashing, registration role isolation, strict owner-or-admin checks, sole-admin demotion protection, and structured `[AUTH AUDIT]` / `[SECURITY AUDIT]` / `[ADMIN AUDIT]` logs. |
| **Cryptographic Webhook Verification** | Defense-in-depth on `/api/v1/workflow/subscription/reminders`: validates Upstash QStash cryptographic signatures (`Upstash-Signature` + current/next signing keys) and/or a configurable `x-workflow-secret` header, failing closed in production. |
| **Cloud-Native Operations** | Non-root `node:22-alpine` Docker image, Kubernetes-style `/health` (liveness) & `/ready` (DB readiness returning `200`/`503`) probes, fail-fast production env validation, pooled Mongoose connections, and `SIGTERM`/`SIGINT` graceful shutdown with a 10s forced-exit guard. |
| **Contract-First API & Automated Tests** | Interactive **OpenAPI 3.0 / Swagger UI** at `/api-docs` plus isolated unit & integration tests using **Vitest**, **Supertest**, and **`mongodb-memory-server`** (zero external DB required to run the suite). |

---

## System Architecture

### Request & Security Pipeline

```mermaid
flowchart LR
    Client["Client / API Consumer"] --> Probes{"/health or /ready?"}
    Probes -- Yes --> ProbeRes["Liveness / MongoDB Readiness"]
    Probes -- No --> Arcjet["Arcjet Middleware\n(Shield + Bot Detection + Token Bucket)"]
    Arcjet -- Denied --> Err4xx["403 Forbidden / 429 Too Many Requests"]
    Arcjet -- Allowed --> Router["Express v1 Router\n(/auth, /users, /subscriptions, /workflow)"]
    Router --> Auth["JWT & RBAC Middleware\n(authorize / authorizeAdmin)"]
    Auth --> Cache{"Redis Cache\n(Upstash REST / Local TCP)"}
    Cache -- Hit --> ClientRes["200 OK JSON"]
    Cache -- Miss / Unavailable --> Mongo[("MongoDB\n(Mongoose 9 Pool)")]
    Mongo --> ClientRes
    Router -- "POST /subscriptions" --> QStash["Upstash QStash / Workflow Trigger"]
```

### Durable Renewal Reminder Workflow

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant API as Express API
    participant DB as MongoDB
    participant QStash as Upstash Workflow / QStash
    participant Email as Resend Email API

    User->>API: POST /api/v1/subscriptions (JWT)
    API->>DB: Persist subscription (auto-calculates renewalDate)
    API->>QStash: workflowClient.trigger({ subscriptionId })
    API-->>User: 201 Created { subscription, workflowRunId }

    loop For daysBefore in [7, 5, 2, 1]
        QStash->>API: POST /api/v1/workflow/subscription/reminders (Signed)
        API->>API: verifyWorkflowRequest (QStash signature / x-workflow-secret)
        API->>DB: Fetch subscription & owner email
        alt Subscription expired
            API->>DB: Update status = "expired"
        else Reminder date in future
            API-->>QStash: context.sleepUntil(reminderDate)
        else Reminder date is today
            API->>Email: sendEmailReminder(to, label, subscription)
        end
    end
```

---

## Tech Stack

- **Runtime & Framework**: Node.js 22 (ES Modules), Express 4
- **Database & ODM**: MongoDB, Mongoose 9 (schema validation, pre-save lifecycle hooks, connection pooling)
- **Caching**: `@upstash/redis` (REST) & `redis` (TCP) behind a fault-tolerant cache-aside wrapper
- **Async Workflows & Messaging**: `@upstash/workflow`, QStash signed webhooks, **Resend** transactional HTML emails, `dayjs`
- **Security**: `@arcjet/node` (Shield WAF, Bot Detection, Token Bucket Rate Limiter), `jsonwebtoken`, `bcryptjs`, `cookie-parser`
- **API Documentation**: OpenAPI 3.0 (`docs/openapi.json`) served via `swagger-ui-express` at `/api-docs`
- **Testing & Tooling**: Vitest 5, Supertest 7, `mongodb-memory-server` 11, ESLint 10, Nodemon
- **Containerization**: Multi-stage-ready `Dockerfile` (`node:22-alpine`, non-root `node` user, `--use-system-ca`) & `docker-compose.yaml` (`redis:7-alpine` healthchecked dependency)

---

## Security & Authorization Architecture

### 1. Edge Protection (`middleware/arcjet.middleware.js`)
- **Arcjet Shield (`LIVE`)**: Protects routes against common injection and web exploits.
- **Bot Protection (`LIVE`)**: Blocks automated scrapers/bots while explicitly allowing verified search engines (`CATEGORY:SEARCH_ENGINE`).
- **Token Bucket Rate Limiting (`LIVE`)**: Refills 5 tokens every 10 seconds up to a capacity of 10 tokens per client, returning `429 Too Many Requests` when exhausted.
- **Local Development Ergonomics**: Automatically bypasses Arcjet checks for loopback traffic (`127.0.0.1`, `::1`, `localhost`) when `NODE_ENV !== "production"`.

### 2. Authentication & Session Management (`middleware/auth.middleware.js`)
- **Flexible Token Extraction**: Accepts JWTs via `Authorization: Bearer <token>`, `x-auth-token` header, or HTTP-only `token` cookie.
- **Registration Role Isolation**: `POST /api/v1/auth/register` normalizes email/username, validates email format, rejects duplicate accounts with `409 Conflict`, and strictly enforces default `role: 'user'` (mass-assignment of `admin` is impossible).
- **Password Hygiene**: Passwords are salted and hashed with `bcryptjs` (`10` salt rounds) in a Mongoose pre-save hook, marked `select: false` at the schema level, and stripped in `User.prototype.toJSON()`.
- **Audit Telemetry**: Missing tokens, expired/invalid JWTs, non-existent user tokens, and unauthorized privilege attempts emit structured `[AUTH AUDIT]`, `[ADMIN AUDIT]`, and `[SECURITY AUDIT]` log entries with HTTP method, URL, and client IP—without leaking credentials.

### 3. Authorization & Least Privilege
- **Owner-or-Admin Enforcement**: User profile lookups (`GET /api/v1/users/:id`), user subscription lookups, and single subscription reads/updates/cancellations enforce strict `owner || admin` checks (`403 Forbidden` otherwise).
- **Anti-Lockout Safeguard**: `PATCH /api/v1/users/:id/role` verifies at least one administrator remains before allowing an admin to demote themselves.
- **Immutable Ownership**: `PUT /api/v1/subscriptions/:id` strips `req.body.user` prior to updating to prevent ownership hijacking.

### 4. Workflow Webhook Protection (`middleware/workflow.middleware.js`)
- `POST /api/v1/workflow/subscription/reminders` validates either:
  1. `x-workflow-secret` (or Bearer secret) matching `WORKFLOW_SECRET`, or
  2. `Upstash-Signature` header verified cryptographically by `@upstash/workflow`'s `serve()` handler when `QSTASH_CURRENT_SIGNING_KEY` and `QSTASH_NEXT_SIGNING_KEY` are configured.
- Fails closed with `401 Unauthorized` in production if neither mechanism is configured.

---

## Domain Modeling & Reliability Engineering

- **Smart Subscription Lifecycle (`models/subscription.model.js`)**:
  - Supports 10 currencies (`USD`, `EUR`, `GBP`, `JPY`, `AUD`, `CAD`, `CHF`, `CNY`, `SEK`, `NZD`), 14 categories, 5 payment methods, and `monthly` / `yearly` billing frequencies.
  - Pre-save hook automatically calculates `renewalDate` from `startDate + frequency` if omitted and transitions overdue `active` records to `expired`.
  - Normalizes `startDate` comparisons to local midnight to avoid time-of-day / timezone edge-case validation failures.
- **Paginated & Bounded Queries**: Filtered views (`/upcoming-renewals`, `/active`, `/expired`, `/canceled`) enforce bounded pagination (`limit` capped at `100`, `days` window capped at `365`) and execute `find()` + `countDocuments()` concurrently via `Promise.all`.
- **Fail-Fast Configuration (`config/env.js`)**: In `production`, server startup immediately throws if critical secrets (`DATABASE_URL`, `JWT_SECRET`, `ARCJET_KEY`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `RESEND_API_KEY`) are missing.
- **Graceful Shutdown (`server.js`)**: Traps `SIGTERM` and `SIGINT`, stops accepting new HTTP connections, cleanly disconnects Mongoose, and forces exit after a 10-second timeout if connections hang.

---

## Admin Creation & Role Management

Because public registration cannot grant administrative privileges, admins are provisioned through controlled operational channels:

### Option 1: CLI Provisioning Script (Recommended)

```bash
# Create a new administrator account
npm run create-admin -- --email admin@example.com --username admin --password SecurePassword123

# Or promote an existing registered user to administrator
npm run create-admin -- --promote --email user@example.com
# or by username:
npm run create-admin -- --promote --username existinguser
```

### Option 2: Admin-Only Role Management Endpoint

```http
PATCH /api/v1/users/:id/role
Authorization: Bearer <ADMIN_JWT>
Content-Type: application/json

{
  "role": "admin"
}
```

---

## API Reference

> Interactive **OpenAPI 3.0 (Swagger UI)** documentation is available at **`GET /api-docs`** when the server is running.
> Note: Both singular (`/api/v1/user`, `/api/v1/subscription`) and plural (`/api/v1/users`, `/api/v1/subscriptions`) route prefixes are mounted for client compatibility.

### Operations & Documentation
| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | Public | Liveness probe (independent of DB state) |
| `GET` | `/ready` | Public | Readiness probe (`200` when MongoDB is connected, `503` otherwise) |
| `GET` | `/api-docs` | Public | Interactive Swagger UI backed by `docs/openapi.json` |

### Authentication (`/api/v1/auth`)
| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/auth/register` | Public | Register a new account (enforces `role: "user"`) |
| `POST` | `/api/v1/auth/login` | Public | Authenticate via email or username + password, returns JWT |
| `POST` | `/api/v1/auth/logout` | Public | Clear session `token` cookie |

### Users (`/api/v1/users`)
| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/users` | Admin | List all registered users (cached) |
| `GET` | `/api/v1/users/:id` | Owner / Admin | Get user profile (`403` for non-owners) |
| `GET` | `/api/v1/users/:id/subscriptions` | Owner / Admin | Get subscriptions for a specific user |
| `PATCH` | `/api/v1/users/:id/role` | Admin | Promote or demote a user (`user` / `admin`) |

### Subscriptions (`/api/v1/subscriptions`)
| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/subscriptions` | Authenticated | List current user's subscriptions (or all with `?all=true` for admins) |
| `GET` | `/api/v1/subscriptions/:id` | Owner / Admin | Get subscription details by ID (cached) |
| `GET` | `/api/v1/subscriptions/user/:id` | Owner / Admin | Get all subscriptions belonging to a user |
| `POST` | `/api/v1/subscriptions` | Authenticated | Create a subscription, invalidate cache, and trigger QStash reminder workflow |
| `PUT` | `/api/v1/subscriptions/:id` | Owner / Admin | Update subscription details and invalidate cache |
| `PATCH` | `/api/v1/subscriptions/:id/cancel` | Owner / Admin | Cancel an active subscription (`409` if already canceled) |
| `GET` | `/api/v1/subscriptions/upcoming-renewals` | Authenticated | Paginated renewals within `?days=30&page=1&limit=20` |
| `GET` | `/api/v1/subscriptions/active` | Authenticated | Paginated active subscriptions |
| `GET` | `/api/v1/subscriptions/expired` | Authenticated | Paginated expired subscriptions |
| `GET` | `/api/v1/subscriptions/canceled` | Authenticated | Paginated canceled subscriptions |
| `GET` | `/api/v1/subscriptions/admin/all` | Admin | List all subscriptions across all users with owner info |

### Workflow Webhook (`/api/v1/workflow`)
| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/workflow/subscription/reminders` | QStash / Secret | Process durable sleep-until renewal reminder workflows |

---

## Environment Variables

Create `.env.development.local` or `.env.production.local` (see `.env.example` for a production template):

```env
# Server
PORT=5500
SERVER_URL="http://localhost:5500"
NODE_ENV=development

# Database
DATABASE_URL="mongodb+srv://<user>:<password>@cluster.mongodb.net/dbname"

# Security & JWT
JWT_SECRET="your-256-bit-secret"
JWT_EXPIRES_IN="1d"
ARCJET_KEY="your-arcjet-key"
ARCJET_ENV="development"

# Caching (Upstash REST for production, or local Redis URL for development)
UPSTASH_REDIS_REST_URL=""
UPSTASH_REDIS_REST_TOKEN=""
REDIS_URL="redis://localhost:6379"

# Upstash & QStash Workflow
QSTASH_URL="http://127.0.0.1:8080"
QSTASH_TOKEN="your-qstash-token"
QSTASH_CURRENT_SIGNING_KEY="your-current-signing-key"
QSTASH_NEXT_SIGNING_KEY="your-next-signing-key"
WORKFLOW_SECRET="your-workflow-shared-secret"

# Transactional Email (Resend)
RESEND_API_KEY="re_xxxxxxxxx"
RESEND_FROM="SubDub <onboarding@resend.dev>"
```

---

## Getting Started

### Local Development

```bash
# 1. Install dependencies
npm install

# 2. Start development server with live reload
npm run dev

# 3. Start production server
npm start
```

### Docker Compose (API + Redis 7)

```bash
# Build and launch the containerized API alongside a healthchecked Redis 7 instance
docker compose up --build
```

The container runs as a non-root `node` user on `node:22-alpine` with system CA certificates enabled (`--use-system-ca`).

---

## Testing & Code Quality

The project includes **unit tests** (services and validation helpers) and **integration tests** (auth, users, subscriptions) powered by **Vitest**, **Supertest**, and **`mongodb-memory-server`** so the full suite runs deterministically without external database dependencies.

```bash
# Run the full unit & integration test suite
npm test

# Run tests in interactive watch mode
npm run test:watch

# Run ESLint across the codebase
npx eslint .
```

---

## Project Structure

```text
subscription-tracker/
├── app.js                     # Express app, probes (/health, /ready), middleware & route mounting
├── server.js                  # Server bootstrap & graceful SIGTERM/SIGINT shutdown
├── Dockerfile                 # Non-root node:22-alpine production container
├── docker-compose.yaml        # Local orchestration (Redis 7 + API service)
├── vitest.config.js           # Vitest sequential runner config with in-memory MongoDB setup
├── config/
│   ├── arcjet.js              # Arcjet Shield, Bot Detection & Token Bucket rules
│   ├── env.js                 # Environment loader & fail-fast production validator
│   ├── redis.js               # Dual-driver cache abstraction (Upstash REST & TCP Redis)
│   └── upstash.js             # Upstash Workflow client
├── controllers/               # Route handlers (auth, users, subscriptions, durable workflow)
├── database/                  # MongoDB connection manager with pooling & timeouts
├── docs/openapi.json          # OpenAPI 3.0 specification
├── middleware/                # Arcjet, JWT/RBAC auth, workflow webhook auth, error mapper
├── models/                    # Mongoose schemas & lifecycle hooks (User, Subscription)
├── routes/                    # Modular v1 routers & Swagger UI router
├── scripts/create-admin.js    # CLI tool for secure admin creation & user promotion
├── tests/
│   ├── setup.js               # mongodb-memory-server lifecycle hooks
│   ├── unit/                  # Unit tests (auth service, subscription service, validation)
│   └── integration/           # End-to-end API tests (auth, users, subscriptions)
└── utils/                     # Email templates, Resend sender, validation helpers
```
