# Deploy

One customer, one stack: `api` (server + worker), `postgres` (with `btree_gist`, `pgvector`), `caddy` (TLS, web app, `/api` proxy).

## Start

```sh
cp .env.example .env   # then set the three passwords
docker compose -f deploy/docker-compose.yml --env-file .env up -d --build
```

- Web: <https://localhost> (Caddy local certificate)
- Health: <https://localhost/api/v1/health> → `{"status":"ok","db":"ok"}`

On start the `api` container runs `prisma migrate deploy` as `eve_owner`, then serves as `eve_app`.

## First administrator

After the first start, set the customer's home jurisdiction and create the first system administrator (the time zone defaults to the jurisdiction's; pass `--time-zone` to override):

```sh
docker compose -f deploy/docker-compose.yml --env-file .env exec   -e EVE_BOOTSTRAP_PASSWORD='choose-a-long-password' api   node dist/cli/bootstrap.js --jurisdiction ir --username admin --contact-address 09120000000
```

R1 delivers one-time login codes only through the stub channel. To see codes in a test environment, set `EVE_STUB_CHANNEL_REVEAL_SECRETS=true` on the `api` service; never in production.

## Uploaded files

Import files live on the `eve_files` volume (`/var/lib/eve/files`), named by their SHA-256. Files of committed imports are kept permanently as audit evidence; those of discarded or abandoned imports are deleted after 30 days (setting `platform.import_retention_days`). Back up this volume together with the database.

## Bale bot

Employees use HR Ops from Bale (R2). To enable it, set two environment variables on the `api` service:

- `EVE_BALE_BOT_TOKEN`: the bot token from Bale's BotFather. A secret: keep it out of the repository and logs.
- `EVE_BALE_API_URL`: optional, default `https://tapi.bale.ai`.

The server only calls out to the Bale API (long polling); no inbound port is opened. Allow outbound HTTPS from the server to the Bale API. Only one `api` instance polls at a time (a database lock); others wait and take over if it stops. Without a token the bot is off and messages go to the stub channel.

An employee links their account by opening the bot and tapping "Share my number". The number must be the sender's own (Bale vouches for it) and must match the contact number of a person employed today in the people file (`contactAddress`, any common Iranian format). After linking, their messages and web login codes go to that Bale chat. Bale chat ids are stored; phone numbers and message texts are not.

## Language model (optional)

Everything in Bale works from the menu buttons without a model. A model only adds understanding of typed requests ("I need an employment certificate"). To enable it, set on the `api` service:

- `EVE_LLM_URL`: base URL of an OpenAI-compatible API, e.g. `http://gpu-host:8000/v1` for vLLM. Empty = no model.
- `EVE_LLM_MODEL`: the model name the server expects.
- `EVE_LLM_API_KEY`: optional bearer key. A secret.
- `EVE_LLM_LOCAL`: `true` only when the model runs on the customer's or our own server (ADR-013). Typed text from employees is sent to the model **only** when this is `true`; otherwise typed text gets the menu.
- `EVE_LLM_TIMEOUT_MS`: optional, default 15000.

Fields labelled sensitive (names, national id, contact, pay) are never sent to any model. Each call is counted in the usage ledger and traced in `llm_call` (prompt id and hash, model, outcome; no text). Requests below the confidence threshold (setting `platform.router.intent_threshold`, default 0.7) get the menu. Before switching a model on, measure it on the agent test set: `EVE_LLM_URL=... EVE_LLM_MODEL=... pnpm agent:eval`.

## Issued documents

Issued PDFs (letters, certificates) are stored on the same `eve_files` volume and never deleted. They are rendered by a headless Chromium baked into the `api` image at build time, so no internet access is needed at run time. Before a company can be issued documents, a system administrator sets its letterhead: upload a PNG or JPEG logo (optional) with `POST /api/v1/platform/documents/letterhead-logo`, then set `platform.documents.letterhead` (`nameFa` required; `nameEn`, `addressFa`, `phone`, `footerFa`, `logoFileRef` optional) customer-wide or per company.

For local development, install the same browser once: `pnpm --filter @eve/api exec playwright-core install chromium-headless-shell`.

## Platform roles

| Role                  | Scope               | Can                                                                                                                               |
| --------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `system_admin`        | customer            | settings, users and role grants, companies (and their org profile and unit levels), usage report; proposes rule-parameter changes |
| `auditor`             | customer or company | read-only, including the audit log, people and the organization structure                                                         |
| `rule_approver`       | customer or company | approves rule-parameter changes (cannot approve their own requests)                                                               |
| `people_data_owner`   | customer or company | imports and corrects the person register (HR Ops pack)                                                                            |
| `org_data_owner`      | customer or company | imports and reads the organization structure; works the findings inbox (HR Ops pack)                                              |
| `org_change_approver` | customer or company | approves structure changes and re-imports (HR Ops pack)                                                                           |

## Database roles

Created once by [postgres/init/01-setup.sh](postgres/init/01-setup.sh) (using [postgres/sql/](postgres/sql/), shared with the test harness) on an empty data volume:

| Role        | Used by     | Rights                                                                     |
| ----------- | ----------- | -------------------------------------------------------------------------- |
| `postgres`  | init only   | superuser                                                                  |
| `eve_owner` | migrations  | owns schema and tables                                                     |
| `eve_app`   | running app | DML on tables (append-only tables revoke UPDATE/DELETE in their migration) |

## Internal registry

Set `IMAGE_REGISTRY` in `.env` (e.g. `harbor.internal/proxy/`, trailing slash) and the `registry` line in `.npmrc`.
