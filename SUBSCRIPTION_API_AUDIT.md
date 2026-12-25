# Subscription Tracker API — Evidence-Based Technical Audit

**Audit scope:** source code, configuration, tests, Docker assets, and API documentation in this repository.  
**Audit date:** 2026-12-25  
**Method:** static source inspection plus the repository test and lint commands. No application files or secrets were modified or exposed.

## Executive summary

This is an implemented Node.js/Express REST API for users and subscription records. Its strongest verified capabilities are Mongoose schema validation and lifecycle hooks, JWT authentication with bcrypt password hashing, owner/admin authorization, cache-aside reads with mutation invalidation, paginated subscription views, and a durable-workflow integration for renewal reminders. The repository also contains Docker and Swagger assets and a passing Vitest/Supertest test suite.

The README uses production-grade language that is broader than the implementation evidence. In particular, there is no CI workflow, no measurable coverage report, no repository/service abstraction layer, no structured logger, and only a small number of workflow/cache/admin tests. The workflow middleware checks a shared secret directly and checks for the presence of a QStash signature before delegating to the Upstash `serve` handler; it is not itself a complete cryptographic verifier. Local development also defaults JWT signing to `change_this_secret`, which is unsafe if accidentally deployed.

## 1. Architecture and code quality

### Project structure

- `app.js` composes Express, JSON/urlencoded parsing, cookies, Arcjet middleware, health/readiness probes, route mounts, Swagger, and the terminal error middleware.
- `server.js` owns process startup, database connection, HTTP listening, signal handling, and graceful shutdown.
- `routes/` defines URL/middleware/controller composition.
- `controllers/` contains request handlers and most application orchestration.
- `models/` contains the Mongoose persistence schemas and lifecycle hooks.
- `middleware/` contains JWT/RBAC, Arcjet, workflow-webhook, and generic error handling.
- `config/` contains environment loading, Redis adapters, Arcjet setup, mail/workflow clients.
- `utils/` contains email rendering/sending and email validation.
- `tests/` contains model/unit tests and HTTP integration tests.

### Separation of concerns

The route/controller/model split is clear and reusable enough for a student project. Middleware is appropriately used for cross-cutting concerns. Controllers, however, combine HTTP response formatting, authorization checks, MongoDB queries, cache-key construction, cache invalidation, and workflow triggering. There is no service or repository layer; `controllers/subscriptions.controllers.js` is a large orchestration module. This is maintainable at the current scale but would benefit from extracting subscription, user, cache, and workflow services before adding more endpoints.

No formal design pattern can be safely claimed beyond ordinary middleware composition and a cache-aside adapter. The Redis wrapper is an adapter/abstraction in practice, but there is no broader dependency-injection or repository pattern.

### Error handling and validation

- Mongoose schema validation covers required fields, enum values, string lengths, numeric bounds, date relationships, and ObjectId references.
- Controllers explicitly validate ObjectId route parameters and map many validation failures to 400 responses.
- `middleware/error.middleware.js` maps Mongoose validation, duplicate-key, cast, and JWT errors.
- Many controllers catch errors locally and return generic 500 responses; this makes responses inconsistent and bypasses the centralized mapper.
- There is no general request-schema validator (for example, Zod/Joi/Ajv) and no explicit body-size limit or sanitization middleware.
- Several pagination parsers use `parseInt`; malformed values can become `NaN`, so the advertised bounded-query guarantee is not complete for all malformed inputs.

## 2. Backend engineering audit

### REST API

Verified route coverage is defined in `routes/`:

- Auth: register, login, logout.
- Users: admin list, owner/admin profile read, owner/admin subscription read, admin role update.
- Subscriptions: current-user list, admin-all list, owner/admin single read/update/cancel, user-specific read, upcoming/active/expired/canceled paginated views, and create.
- Workflow: renewal reminder webhook.
- Operational/docs endpoints: `/health`, `/ready`, `/api-docs`.

`app.js` mounts both singular and plural subscription/user prefixes. This is convenient for compatibility but duplicates the public API surface. OpenAPI documentation is materially incomplete: it documents only a subset of implemented subscription/user routes and does not document the singular aliases, health/readiness endpoints, or most responses.

### MongoDB schemas and relationships

`models/user.model.js` defines unique, trimmed username/email fields, a `user/admin` role enum, timestamps, a hidden password field, and a pre-save bcrypt hook. `models/subscription.model.js` references `User` through an indexed `user` ObjectId and validates subscription domain fields.

The only explicit secondary index found is the subscription `user` index. There are no explicit indexes for common filters/sorts such as `{ user, status }` or `{ user, renewalDate }`, and no compound-index strategy. Query efficiency is improved by field projection, `.lean()`, pagination, sorting, and concurrent data/count queries, but large datasets may still scan or sort inefficiently.

### Authentication, password security, and RBAC

- JWTs are signed in `controllers/auth.controllers.js` with `JWT_SECRET` and `JWT_EXPIRES_IN`.
- `middleware/auth.middleware.js` accepts Bearer/raw Authorization, `x-auth-token`, or a `token` cookie, verifies the JWT, reloads the user, and strips password selection.
- Passwords are salted and hashed with bcryptjs (10 rounds) in `models/user.model.js`; `select: false` and `toJSON()` reduce accidental exposure.
- Public registration ignores the request `role`, so callers cannot self-register as admin.
- `authorizeAdmin` gates admin endpoints; owner-or-admin checks protect profiles and subscription records.
- `scripts/create-admin.js` provides an operational creation/promotion path and `updateUserRole` protects against demoting the sole remaining admin.

Important limitations: logout only clears a cookie and cannot revoke a JWT already issued; tokens are otherwise stateless. In non-production, `config/env.js` supplies a predictable fallback JWT secret. The registration controller performs a duplicate pre-check, but concurrent registrations still rely on database unique indexes and the duplicate-key mapper for race safety. No password strength policy, account lockout, refresh-token rotation, MFA, or token revocation store is implemented.

### Input validation and sanitization

Mongoose validation is meaningful for subscription creation/update with `runValidators: true` on updates. Registration validates required fields and email syntax and normalizes email/username. Ownership mutation is blocked by deleting `req.body.user` in `updateSubscription`.

There is no dedicated sanitization against HTML/NoSQL operator payloads, no explicit max request body size, no password complexity rule in registration, and no comprehensive validation for every endpoint/query parameter. Email HTML is constructed with interpolated user/subscription values without escaping; this is a potential HTML-injection risk in generated mail.

### Subscription lifecycle and date calculations

`models/subscription.model.js` calculates a missing renewal date by adding one month or twelve months to `startDate`, and changes an active record to `expired` when its renewal date is in the past during `save`. It supports active/inactive/expired/canceled states and a separate cancel endpoint that rejects repeat cancellation with 409.

The implementation is not a full recurring billing engine: it does not create the next billing period, charge money, or update renewal dates after an actual renewal. The pre-save lifecycle hook does not run for `findByIdAndUpdate`, so changing `startDate`/`frequency` through the update endpoint does not automatically recalculate a previously stored `renewalDate`. The date validation normalizes start-date comparison to local midnight, while the expiry comparison uses the current timestamp, so timezone/day-boundary behavior should be tested explicitly.

### Background workflow and reminder emails

`controllers/subscriptions.controllers.js#createSubscription` persists the subscription and attempts to trigger an Upstash Workflow endpoint. Trigger failures are logged but swallowed; the API still returns 201 and uses the subscription ID as a fallback workflow identifier. This means workflow delivery is best classified as **partially reliable**, not guaranteed.

`controllers/workflow.controllers.js` uses Upstash `serve`, `context.run`, and `context.sleepUntil` to fetch a subscription, sleep until 7/5/2/1 days before renewal, send a Resend email, and mark overdue active subscriptions as expired. The email sender validates required arguments, selects one of four templates, and rethrows Resend errors. There is no test proving the external workflow trigger, sleep scheduling, signature verification, expiration transition, or email delivery.

### Redis caching and invalidation

`config/redis.js` exposes `cache.get/set/del` and selects Upstash REST when both REST variables are present, otherwise local TCP Redis outside test/production. It JSON-serializes values, applies a 300-second TTL, catches Redis failures, and returns cache misses/failure booleans so MongoDB remains the source of truth.

Reads are cached for user lists, individual users, user subscription lists, all subscriptions, and individual subscriptions. Mutations invalidate relevant user/item/all-list keys for role changes and subscription create/update/cancel. This is a real cache-aside implementation, but invalidation is manual and incomplete for every possible write path; no cache stampede protection, versioning, metrics, or explicit negative-cache policy exists. The local Redis connection attempt is fire-and-forget, so startup does not wait for cache readiness.

### Rate limiting, logging, and security

`config/arcjet.js` configures live Shield, bot detection, and a token bucket of refill rate 5/10 seconds with capacity 10. `middleware/arcjet.middleware.js` maps rate-limit decisions to 429 and bot/other denials to 403, while bypassing localhost in non-production. This is implemented configuration, but its actual remote enforcement depends on a valid Arcjet key and external service; the test suite does not verify it.

Logging uses `console`/Morgan dependency metadata rather than a structured logging library. Audit prefixes such as `[AUTH AUDIT]`, `[SECURITY AUDIT]`, and `[ADMIN AUDIT]` improve human searchability, but logs are not JSON, correlation-ID based, centrally shipped, or redaction-tested. Error logging may include raw error objects. `morgan` is listed but not used in `app.js`.

The workflow middleware accepts a matching `x-workflow-secret`/Bearer secret. For QStash, it checks that signing keys and a signature header exist, then relies on the Upstash `serve` handler to perform verification. The middleware itself does not cryptographically validate the signature. In production it fails closed when neither mechanism is configured, which is good defense-in-depth, but the shared-secret path is bearer-style and no replay protection is visible.

## 3. Testing audit

### Observed execution

`npm test` completed successfully with **6 test files and 23 tests passed**. `npx eslint .` completed without reported diagnostics. No coverage script or coverage configuration was found, so coverage percentage is **not measurable from the repository**. The test run uses `mongodb-memory-server`, serial file execution, and a shared setup that clears User and Subscription collections between tests.

### What is meaningfully tested

- Registration success, duplicate email, invalid email, login success, wrong password, missing token, invalid token, and valid JWT route access.
- Subscription creation, list, single read, update, cancel, invalid subscription payload, and cross-user access denial.
- User self-profile access and cross-user profile denial.
- Bcrypt password hashing and default user role at the model level.
- Automatic renewal date creation and a future renewal remaining active.
- Email-format helper behavior.

### Gaps in test depth

There are no tests for admin-only success/denial, role updates, sole-admin protection, cache hits or invalidation, Redis outage fallback, Arcjet responses, workflow signatures/secrets, Upstash trigger failure, `context.sleepUntil`, reminder delivery, expired transition, email rendering/sending, pagination boundaries, admin `all=true`, `/ready`, graceful shutdown, OpenAPI routes, duplicate username, JWT expiry, cookie/x-auth-token extraction, malformed IDs on every route, update ownership stripping, or rate limits. External integrations are not mocked because the tested controllers do not exercise those branches. The suite therefore demonstrates core CRUD/auth behavior but not the repository’s strongest distributed-systems claims.

## 4. DevOps and documentation

- `Dockerfile` uses `node:22-alpine`, production dependency installation, copies application modules, runs as the non-root `node` user, exposes port 10000, and starts `server.js` with system CA support.
- `docker-compose.yaml` defines Redis 7 Alpine with a `redis-cli ping` healthcheck and an app dependency on Redis health. The compose app deliberately sets `DATABASE_URL` to empty, so it is not an end-to-end Mongo-backed deployment configuration by itself. It references `.env.development.local`; that file is not reproduced in this report.
- `server.js` has a 5-second MongoDB server selection timeout, a 10-connection Mongoose pool, and SIGTERM/SIGINT graceful shutdown with a 10-second forced-exit guard.
- `/health` is an independent liveness response; `/ready` checks Mongoose connection state and returns 200/503.
- `docs/openapi.json` is OpenAPI 3.0.3 and is served through `swagger-ui-express`, but its path and schema coverage is incomplete relative to the routes.
- No `.github` directory or GitHub Actions workflow exists, so CI/CD is **not implemented** in this repository. There is no deployment manifest, healthcheck for the app container, metrics endpoint, tracing, alerting, or log aggregation configuration.
- `config/env.js` loads `.env.<NODE_ENV>.local` and fail-fast validates several production variables. The validator does not require QStash signing keys, `WORKFLOW_SECRET`, `QSTASH_URL`, or `QSTASH_TOKEN`, despite workflow functionality depending on them.

## 5. Evidence-based feature matrix

| Feature | Status | Evidence (file path) | Technical explanation | Quality/limitations |
|---|---|---|---|---|
| Modular Express REST API | Fully implemented | `app.js`, `routes/*.routes.js`, `controllers/*.controllers.js` | Express app mounts versioned auth, user, subscription, workflow, health, readiness, and Swagger routes. | Controllers are large and mix transport, authorization, persistence, and integration logic. |
| MongoDB/Mongoose user and subscription models | Fully implemented | `models/user.model.js`, `models/subscription.model.js`, `database/mongodb.js` | Schemas, refs, enums, validation, timestamps, pooling, and lifecycle hooks are present. | Only a small index strategy is present; no repository layer. |
| JWT authentication | Fully implemented | `controllers/auth.controllers.js`, `middleware/auth.middleware.js` | Register/login issue signed JWTs; middleware verifies tokens and reloads the user. | Stateless logout cannot revoke already issued JWTs; test fallback secret is predictable outside production. |
| Password hashing | Fully implemented | `models/user.model.js`, `tests/unit/auth.service.test.js` | bcryptjs hashes on save with 10 salt rounds; password is hidden by default and removed by `toJSON`. | No password-strength, breach, lockout, or MFA controls. |
| Admin/user RBAC | Fully implemented | `middleware/auth.middleware.js`, `routes/user.routes.js`, `routes/subscription.routes.js`, `controllers/user.controllers.js` | Admin middleware and owner-or-admin checks protect endpoints; role changes are constrained. | Admin success/sole-admin behavior is not integration-tested. |
| Subscription CRUD and cancellation lifecycle | Fully implemented | `controllers/subscriptions.controllers.js`, `routes/subscription.routes.js` | Create/read/update/cancel and filtered views are wired; cancellation is idempotency-aware with 409. | No payment processing or recurring rebilling. |
| Renewal-date calculation | Fully implemented | `models/subscription.model.js`, `tests/unit/subscription.service.test.js` | Missing renewal dates are derived from monthly/yearly frequency; overdue active records become expired on save. | Update queries bypass the pre-save recalculation hook; timezone edge cases are not fully tested. |
| Durable renewal reminders | Partially implemented | `controllers/subscriptions.controllers.js`, `controllers/workflow.controllers.js`, `config/upstash.js` | Creation attempts to trigger Upstash Workflow; workflow sleeps at 7/5/2/1 days, emails, and expires overdue records. | Trigger failures are swallowed; no workflow/email integration tests; external credentials/services are required. |
| Email reminder delivery | Partially implemented | `utils/send-email.js`, `utils/email-template.js` | Resend sender and four HTML/text templates exist and errors are rethrown. | No escaping, delivery tests, retry policy, unsubscribe implementation, or verified production sender flow. |
| Redis cache-aside | Fully implemented | `config/redis.js`, `controllers/user.controllers.js`, `controllers/subscriptions.controllers.js` | Upstash/local Redis adapter supports JSON get/set/delete, TTL, graceful fallback, and manual invalidation. | No stampede protection, metrics, or comprehensive invalidation tests. |
| Cache invalidation | Partially implemented | `controllers/user.controllers.js`, `controllers/subscriptions.controllers.js` | Role and subscription mutations delete item/user/all-list cache keys. | Manual key maintenance can miss future write paths; some reads such as user-specific subscriptions are uncached. |
| Arcjet WAF/bot/rate limiting | Partially implemented | `config/arcjet.js`, `middleware/arcjet.middleware.js` | Live Shield, bot detection, and token bucket are configured and mapped to HTTP denials. | Enforcement depends on external Arcjet configuration; localhost bypass exists in non-production; no tests. |
| Workflow webhook authentication | Partially implemented | `middleware/workflow.middleware.js`, `routes/workflow.routes.js`, `controllers/workflow.controllers.js` | Shared secret is compared; signature presence is gated before Upstash `serve` handling. | Middleware does not itself cryptographically verify a signature; replay/rate controls are not shown. |
| Input validation/sanitization | Partially implemented | `utils/validation.js`, `models/*.model.js`, controllers | Required fields, email syntax, enums, bounds, dates, and route IDs are validated. | No central request schemas, body limits, HTML escaping, or broad NoSQL/input sanitization. |
| Structured logging/observability | Not implemented | `app.js`, `package.json`, middleware/controllers | Human-readable console audit prefixes and error logs exist. | No structured logger, correlation IDs, metrics, tracing, log sink, or monitoring configuration. |
| Unit/integration testing | Fully implemented | `tests/unit/*.test.js`, `tests/integration/*.test.js`, `tests/setup.js` | 23 tests pass using Vitest, Supertest, and in-memory MongoDB. | Coverage is not measured; external integrations and many security/edge cases are untested. |
| Docker containerization | Fully implemented | `Dockerfile`, `docker-compose.yaml` | Alpine Node 22 image, non-root user, production install, Redis service, health dependency. | Compose app has no Mongo service and forces an empty DB URL; no container CI/build verification. |
| CI/CD pipeline | Not implemented | Repository root; no `.github/` directory | No GitHub Actions workflow or equivalent pipeline is present. | Do not claim automated CI/CD. |
| Swagger/OpenAPI documentation | Partially implemented | `docs/openapi.json`, `routes/swagger.routes.js` | OpenAPI 3.0.3 is served in Swagger UI. | Specification covers only a subset of actual endpoints and response schemas. |

## 6. Five strongest engineering decisions

1. **Security boundaries are explicit:** JWT verification, admin authorization, owner checks, role isolation at registration, password hiding, and ownership immutability are directly visible in middleware/controllers/models.
2. **Domain rules live close to the data model:** subscription enums, bounds, date validation, renewal calculation, and expiration transitions are centralized in the Mongoose schema rather than scattered across route handlers.
3. **Cache failures do not take down core reads:** `config/redis.js` catches cache errors and returns misses/false, allowing MongoDB-backed requests to continue.
4. **Operational lifecycle is considered:** health/readiness probes, bounded Mongo connection timeouts/pool size, non-root Docker execution, and graceful signal shutdown are implemented.
5. **Tests use a realistic HTTP/database boundary:** Supertest exercises Express routes and `mongodb-memory-server` gives isolated persistence without requiring a developer’s external MongoDB instance.

## 7. Five biggest technical weaknesses

1. **Workflow reliability is overstated:** subscription creation returns success even when workflow triggering fails, and the fallback workflow ID is only the subscription ID—not proof of a scheduled workflow.
2. **Security defaults and webhook verification need hardening:** development JWT fallback is predictable, email HTML is not escaped, and the workflow middleware’s signature check is presence-based before delegation rather than a self-contained cryptographic verification step.
3. **The test suite does not cover the highest-risk integrations:** Redis, Arcjet, QStash, Resend, caching invalidation, admin paths, and workflow expiry/reminders are untested.
4. **No CI/CD or measurable coverage exists:** passing local tests do not establish automated regression protection or a known coverage level.
5. **Scalability/maintainability are limited by controller coupling and indexes:** persistence/cache/workflow logic is concentrated in controllers, while common subscription filters lack explicit compound indexes.

## Security issues and production-readiness gaps

- Remove the non-production default JWT secret and require an explicit secret for any deployed environment.
- Escape all user-controlled values before inserting them into HTML email templates.
- Add centralized request validation, body-size limits, and explicit sanitization where Mongo operators or HTML are accepted.
- Add JWT revocation/short-lived access plus refresh-token rotation if logout/revocation semantics are required.
- Make workflow scheduling failure observable and decide whether subscription creation should fail, retry, or use an outbox/retry mechanism.
- Add replay protection and direct cryptographic verification tests for QStash webhook requests.
- Add compound MongoDB indexes for the actual query patterns after measuring them, likely around user/status/renewalDate.
- Add structured JSON logging with request IDs and safe redaction, plus metrics and alerting.
- Add CI to run lint/tests, coverage thresholds, dependency/security checks, and Docker build validation.
- Complete OpenAPI coverage and keep it contract-tested against the routes.

## 8. Resume optimization

### Recommended project title

**SubDub — Subscription Management & Renewal Reminder API**

### Verified technology stack

Node.js 22, Express 4, ES Modules, MongoDB, Mongoose 9, Redis (Upstash REST and node-redis TCP adapter), Upstash Workflow/QStash, Resend, JWT (`jsonwebtoken`), bcryptjs, Arcjet, Docker/Compose, Vitest, Supertest, `mongodb-memory-server`, Swagger UI/OpenAPI 3.0.

### Resume-ready bullets

1. **Built** a modular Express REST API for subscription and user management with Mongoose schemas, ownership relationships, enum/range/date validation, CRUD operations, cancellation, renewal views, and bounded pagination.
2. **Implemented** JWT authentication and role-based access control with bcrypt password hashing, protected admin operations, owner-or-admin authorization checks, registration role isolation, and safeguards against demoting the sole administrator.
3. **Developed** a cache-aside layer supporting Upstash Redis REST and local TCP Redis with JSON serialization, 300-second TTLs, graceful cache failure fallback, and explicit invalidation across subscription and user mutations.
4. **Integrated** Upstash durable workflows and Resend email templates to schedule renewal reminders at 7, 5, 2, and 1 days before renewal and transition overdue active subscriptions to `expired`.
5. **Containerized and tested** the backend with a non-root Node 22 Alpine image, Docker Compose Redis health dependencies, health/readiness probes, graceful shutdown handling, Vitest/Supertest integration tests, and an in-memory MongoDB test environment.

**Resume accuracy note:** Do not add performance percentages, user counts, uptime, deployment scale, or “CI/CD pipeline” claims; none are evidenced in the repository. Describe workflow scheduling as an integration, not as a guaranteed delivery SLA.

### Source files supporting the resume bullets

- Bullet 1: `app.js`, `routes/subscription.routes.js`, `routes/user.routes.js`, `controllers/subscriptions.controllers.js`, `models/subscription.model.js`.
- Bullet 2: `controllers/auth.controllers.js`, `middleware/auth.middleware.js`, `models/user.model.js`, `controllers/user.controllers.js`, `scripts/create-admin.js`.
- Bullet 3: `config/redis.js`, `controllers/user.controllers.js`, `controllers/subscriptions.controllers.js`.
- Bullet 4: `controllers/subscriptions.controllers.js`, `controllers/workflow.controllers.js`, `utils/send-email.js`, `utils/email-template.js`, `config/upstash.js`.
- Bullet 5: `Dockerfile`, `docker-compose.yaml`, `server.js`, `app.js`, `vitest.config.js`, `tests/setup.js`, `tests/integration/`, `tests/unit/`.

## 9. Implementation-specific interview questions

1. **Architecture:** Why are the subscription controller, cache operations, and workflow trigger coupled in one module, and how would you refactor them into services/repositories while keeping HTTP concerns separate?  
   **Evidence:** `controllers/subscriptions.controllers.js`, `routes/subscription.routes.js`
2. **Authentication:** How does token extraction work across Bearer Authorization, raw Authorization, `x-auth-token`, and cookies, and what are the security trade-offs of supporting all four?  
   **Evidence:** `middleware/auth.middleware.js`, `app.js`
3. **Authorization:** How do owner-or-admin checks protect cached and uncached subscription reads, and what would happen if ownership were not rechecked on a cache hit?  
   **Evidence:** `controllers/subscriptions.controllers.js`, `controllers/user.controllers.js`
4. **Database design:** Which queries are indexed today, which subscription list queries are likely to need compound indexes, and how would you validate that with MongoDB explain plans?  
   **Evidence:** `models/subscription.model.js`, `controllers/subscriptions.controllers.js`
5. **Lifecycle edge cases:** What happens when `startDate` or `frequency` changes through `findByIdAndUpdate`, given that renewal calculation is in a pre-save hook? How would you make the invariant reliable?  
   **Evidence:** `models/subscription.model.js`, `controllers/subscriptions.controllers.js`
6. **Redis:** How does the cache abstraction fail open when Redis is unavailable, and what stale-data or cache-invalidation scenarios remain?  
   **Evidence:** `config/redis.js`, `controllers/user.controllers.js`, `controllers/subscriptions.controllers.js`
7. **Background jobs:** What guarantees exist after `createSubscription` returns 201 if Upstash workflow triggering fails, and how would you design retries or an outbox?  
   **Evidence:** `controllers/subscriptions.controllers.js`, `controllers/workflow.controllers.js`
8. **Webhook security:** What does the workflow middleware actually verify locally versus what is delegated to Upstash `serve`, and how would you test forged signatures, replay, and missing keys?  
   **Evidence:** `middleware/workflow.middleware.js`, `controllers/workflow.controllers.js`, `routes/workflow.routes.js`
9. **Testing strategy:** Which high-risk behavior is absent from the 23 passing tests, and how would you mock Redis, Arcjet, QStash, and Resend without making tests superficial?  
   **Evidence:** `tests/`, `config/redis.js`, `config/arcjet.js`, `controllers/workflow.controllers.js`, `utils/send-email.js`
10. **DevOps:** What do `/health`, `/ready`, Docker’s non-root user, and graceful shutdown each guarantee, and what would you add to make this deployable with CI/CD and observable in production?  
    **Evidence:** `app.js`, `server.js`, `Dockerfile`, `docker-compose.yaml`, repository root (no `.github/` directory)

## Final classification

The repository is a **working, testable backend project with real authentication, authorization, persistence, caching, workflow, containerization, and documentation implementations**, not merely a scaffold. It is suitable for a resume when described with the verified bullets above. It should not be described as fully production-grade or CI/CD-enabled without additional work, because workflow reliability, integration testing, observability, input hardening, coverage measurement, API documentation completeness, and deployment automation remain incomplete.
