# Rollapp

Feature code is grouped under `src/modules`, `server/modules` and `shared/modules`. See the [Rollapp module map](docs/modules/README.md) for entry points and verification.

Rollapp is a full-stack wishlist service: users collect wishes, share lists, follow friends, and reserve gifts without spoiling the surprise.

The product is an independent functional alternative to popular wishlist services. It does not reuse Oh My Wishes branding, code, editorial content, or visual assets.

## What is included

- Yandex ID sign-in with HTTP-only sessions.
- Telegram Mini App authentication with explicit one-time account linking.
- Public profiles and shareable list links.
- Multiple lists with public, followers-only, link-only, and private visibility.
- Wishes that may belong to several lists at once.
- Product metadata recognition from Open Graph/Product JSON-LD with SSRF protection, trusted image-CDN checks, and an isolated Chromium fallback for protected retailer pages.
- Prices, priorities, private wishes, multiple reservations, and fulfilled archive.
- Anonymous reservations that never expose the giver to the wish owner.
- Follows, friend search, and birthdays.
- Rolls wallets: a one-time 100-roll welcome credit, private transaction history, and participant-to-participant transfers without fees.
- Responsive desktop and mobile UI.

### Grocery retailer metadata

For exact Yandex Lavka, Lenta, and Samokat product links, the metadata endpoint
first tries the ordinary SSRF-protected HTML fetch. Lavka currently exposes its
Product JSON-LD directly. Lenta can use an isolated Chromium fallback. Samokat
browser rendering is enabled only when an approved CDP renderer is explicitly
configured. A result is accepted only when
the final URL still identifies the same product, Product JSON-LD is present, and
its image belongs to that retailer's product CDN. Prices are snapshots for the
server/default store region and may differ at the user's address.

The runtime Docker image contains Chromium and Xvfb. Rollapp deliberately does
not solve or bypass interactive CAPTCHAs. For reliable production Samokat
imports, point `RETAILER_BROWSER_CDP_URL` at an approved browser renderer or use
an official retailer data integration. The browser's
network allowlist changes per retailer, requests are serialized and deduplicated,
service workers are disabled, and application secrets are not passed to the
browser process. A remote CDP renderer must additionally enforce an outbound
firewall that blocks loopback, private, link-local, and metadata-service ranges;
the application checks public DNS but cannot pin DNS inside a third-party
browser. Existing `SAMOKAT_*` settings remain supported as aliases.

For a local browser-assisted food-retailer workflow, load the companion
extension from `browser-extension/` in Chrome or Comet. On an explicit import it
opens the exact Samokat, Yandex Lavka or Lenta product in an inactive tab of the
user's regular browser profile, returns only the product metadata to Rollapp and
closes the temporary tab. The extension is limited to product pages on those
three stores, localhost and the production Rollapp origin.

## iOS

The [Rollapp iOS project](ios/README.md) provides a native SwiftUI wishlist and friends screens on iPhone and iPad. It uses Xcode and requires iOS 17 or later. The [iOS workflow](.github/workflows/rollapp-ios-build.yml) builds the simulator app and an unsigned device archive. The workflow can also run the simulator smoke check on demand.

## Android

The [Android client](android/README.md) uses Jetpack Compose. The [Android workflow](.github/workflows/android.yml) checks the project, builds an Android App Bundle, and uploads a debug APK.

## macOS app

Rollapp for macOS is a native AppKit/SwiftUI client of the production JSON API. It includes editable planning, basic Wishlist editing and read-only views for catalog, personal spheres, orders and rolls. Sign-in uses a one-time code with PKCE and stores the resulting session in Keychain. Approve the code on a signed-in device under «Профиль → Приложение iPhone». The client rejects HTTP redirects and does not open a browser or embed WebKit. It requires macOS 12 or later and an internet connection.

Build the universal Apple Silicon and Intel app on a Mac with Xcode Command Line Tools:

```bash
npm run build:macos
open dist-macos/Rollapp.dmg
```

Drag Rollapp to Applications. The build also creates `dist-macos/Rollapp.app`, which you can open directly. Local builds use an ad hoc signature. Set `ROLLAPP_MACOS_SIGNING_IDENTITY` to a Developer ID Application identity to sign a distributable build, then notarize and staple the disk image before publishing it.

The macOS source lives in `macos/`. The [Test and deploy to Yandex Cloud workflow](.github/workflows/deploy-yandex-cloud.yml) builds the desktop app on macOS and the web service on Linux from the same commit. The jobs run independently. Download `Rollapp.dmg` from the `rollapp-macos-<commit>-<attempt>` artifact in the workflow run. CI builds use an ad hoc signature.

## Local development

Requirements: Node.js 22+ and npm.

```bash
npm install
npm run dev
```

Open `http://localhost:5172` (override with `ROLLAPP_DEV_FRONTEND_PORT`). Local development requires the configured production PostgreSQL database and always disables demo fallback. Configure `DATABASE_URL` or `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER` and the existing Lockbox credentials in `.env`. TLS certificate verification stays enabled.

`APP_ORIGIN` should contain the frontend origin. The frontend and its readiness check use the same configured port.

### Rollapp MCP

Connect a client to `/mcp` over Streamable HTTP using OAuth with automatic client registration and PKCE, or a profile key. Planning and Wishlist are available by default. Write access and personal sections are separate choices. The local stdio adapter accepts the same key with `--token`. See the [connection and token instructions](docs/mcp.md).

### Persistent production connection

Direct TLS access to the configured production database is the default (`ROLLAPP_DATABASE_CONNECTION=direct`). On macOS, enable a persistent development service with:

```bash
npm run dev:keepalive
npm run dev:keepalive:status
```

The service starts at login and macOS restarts it after an exit. Every 30 seconds it checks the API health endpoint, which runs `SELECT 1` against production PostgreSQL. Three consecutive failures restart the development processes; the PostgreSQL pool reconnects after transient network changes. While the Mac sleeps or the network is offline, connectivity cannot be maintained; the service recovers when connectivity returns. No database credentials are written to the LaunchAgent: the application reads its existing configuration and Lockbox credentials at startup.

Leave this service running between tasks. To explicitly disable both autostart and the running service, use `npm run dev:keepalive:stop`. `npm run dev:production` starts a background session without installing autostart; its status and stop commands are `dev:production:status` and `dev:production:stop`.

For a private-only database, set `ROLLAPP_DATABASE_CONNECTION=tunnel` and configure `ROLLAPP_TUNNEL_SSH_HOST`, `ROLLAPP_TUNNEL_SSH_USER` and, when needed, `ROLLAPP_TUNNEL_SSH_KEY`. The tunnel reconnects automatically and keeps `PGSSL_SERVERNAME` set to the original database hostname. Its readiness check requires a PostgreSQL response, not just a listening local port. Use `db:tunnel:status` to diagnose it. Process-inspection permission failures preserve the PID file instead of launching duplicate controllers.

Useful commands:

```bash
npm run check:release
npm run check:comprehensive
npm run test:drawers
npm run test:planning:production
```

`check:release` runs the database-free unit suite, shadcn/UI audit, required browser checks for business registration, controls, details, dates, form actions and text editing, then the production build. The deployment workflow uses the same command. `npm test` aliases `test:unit`; `npm run check` aliases `check:release`. Unit discovery rejects direct database fixtures and excludes integration/legacy memory tests. Do not use bare `node --test` or the mutating historical `test:visual` for ordinary verification.

`check:comprehensive` also runs the complete navigation, action-rail, To Do, native-form, catalog-page and drawer matrices, then writes a JSON report with the tested SHA and workspace state. The current UI acceptance criteria, live review and deployment/recovery instructions are in [docs/verification.md](docs/verification.md).

Database checks use the configured production connection explicitly. `test:planning:production` verifies task persistence, recurrence, named boards/calendars/To Do lists, and owner isolation inside transactions that roll back all fixture writes. `test:drawers` uses presentation fixtures that reject API requests and checks mobile pages, desktop drawers, keyboard fit, and scroll restoration without saving application data.

### Business registration

New business accounts choose a required category: psychologist/coach → Identity, doctor → Health, seller → Wishlist, teacher → Education, career consultant → Career. Categories restrict which client spaces can be requested; client consent remains required. Existing uncategorized business accounts retain their grants. See [docs/business-accounts.md](docs/business-accounts.md) for the storage contract, eight-viewport checks and the separately authorized nullable-column migration. Normal startup verifies the schema without applying it.

### OhMyWishes brand import

`npm run catalog:import:ohmywishes:brands -- --output=/tmp/ohmywishes-brands.json` reads the eleven selected public storefronts, paginates at the provider's 30-item limit, and fetches each full product card. It verifies counts, duplicate IDs and brand ownership before any database writes. The output path must not already exist.

Import a reviewed snapshot with `npm run catalog:import:ohmywishes:brands -- --input=/tmp/ohmywishes-brands.json --apply`. This uses the configured production PostgreSQL and Lockbox credentials; add `--production` only when using the configured SSH tunnel. All brands and products are upserted in one transaction, with no user-wishlist changes or catalog deletions. The importer creates only its two brand metadata tables and requires the existing catalog table.

The brand selector and storefront pages read these stored records. Full descriptions, prices and shop URLs are stored in `external_catalog_items`; the original product payloads (including every photo), provider URLs and brand associations are stored in `external_catalog_brand_items`. Reimports replace the current storefront snapshot without duplicating products. The selection importer preserves these brand records. Recommendation loading remains separate.

Use `--input=/tmp/ohmywishes-brands.json --verify` for a read-only comparison of the production data and 48-item application pagination against the collected snapshot.

### Rolls

Open **Роллы** in the service switcher (`/app/rolls`). Every registered account receives 100 whole rolls once. Email and Yandex registrations create the wallet in the same transaction as the account; older accounts are covered by the explicit backfill and by first wallet access. Accounts registered after the wish-reward launch also receive 100 rolls for each of their first 10 newly created wishes, including wishes added manually, copied from another participant, or added from the catalog. Deleting, fulfilling, restoring, or editing a wish never grants the reward again. Rolls are internal community units used for transfers and purchases in the Rollapp store; they can be purchased with Telegram Stars and cannot be withdrawn.

`npm run rolls:grant` checks the configured production database and reports the target without writes. `npm run rolls:grant -- --apply` creates the two additive wallet tables and credits accounts that have no welcome transaction. Repeating it does not reset balances or credit anyone twice. The audit compares every balance with the transaction ledger and checks total balances against issued rolls.

`GET /api/rolls` returns only the authenticated user's balance and history (`offset` pagination). `GET /api/rolls/recipients?q=...` searches public names/usernames without exposing contact information or balances. `POST /api/rolls/transfers` accepts `{ recipientId, amount, note, idempotencyKey }`; the sender always comes from the session. Amounts are whole numbers from 1 to 1,000,000,000, comments are limited to 280 characters, and a UUID request key is required. Wallet locks are acquired in a stable order; debit, credit and ledger entry commit together. A retry with the same key returns the original transfer, while changed parameters are rejected. The browser retains unresolved request keys through reloads.

The «Заказы» button and the direct URL `/app/orders` open the order drawer over the store. `GET /api/rolls/orders` returns every purchase for the authenticated user. `POST /api/rolls/orders/:purchaseId/refund` atomically marks an active order as refunded and restores its exact roll amount. Repeating a refund returns the existing result without another credit. The endpoints are scoped to the authenticated owner.

Run `npm run test:rolls:production` to verify real PostgreSQL behavior. All test writes, including fixture users and wallet/schema changes, are rolled back. It never substitutes a local or in-memory database.

**Пополнить** offers 100 / 500 / 1,000 rolls for 10 / 50 / 100 Telegram Stars. Purchases require a linked Telegram identity and accepted terms. Only a server-verified `successful_payment` credits the wallet; invoice retries and repeated Telegram updates are idempotent. The support contact is loaded from operational database settings. See [Telegram Stars setup, delivery, and verification](docs/telegram-stars.md) before rollout, including updating the external polling worker. `npm run test:stars:production` runs rollback-only PostgreSQL checks; after building, `npm run test:stars:visual` also checks desktop/mobile purchase flows without charging Stars.

### CDEK pickup for store cats

Buying a cat in `/app/store` first opens CDEK pickup selection, then a purchase review. Start typing in the city combobox and choose a match, then optionally enter a street, house number, metro station or pickup code in the address field below. Results are restricted to the exact CDEK city code; changing the city clears the address and selected pickup point. Three results are shown per page to keep the dialog compact. Once a point is chosen, the search controls and result list collapse into a single selected-point card with an interactive Yandex map and a control to choose another point. The selected and review states fit normal desktop and mobile viewports without nested scrollbars, and every child is constrained to the dialog width. Rolls are charged only after confirmation. The server requires `pickupPointCode`, resolves it from the production catalog and stores an authoritative delivery snapshot in `roll_store_purchases.delivery` in the same transaction as the debit. Unresolved purchases retain their request key and pickup point in session storage, including across reloads.

`npm run cdek:import` checks the configured production database and downloads the official [CDEK XML feed](https://integration.cdek.ru/pvzlist.php?type=PVZ) without writes. `npm run cdek:import -- --apply` adds the catalog table and nullable delivery column, then atomically replaces the catalog snapshot. Existing orders and balances are unchanged. Only active Russian PVZ with `IsHandout=true` are included; lockers and non-handout offices are excluded. No API key is required for this public feed.

`GET /api/delivery/cdek/cities` returns unique cities with region labels to distinguish namesakes. `GET /api/delivery/cdek/points?cityCode=...&q=...&offset=0` returns that city’s pickup points; an empty address returns all its points. Both endpoints require authentication. The server reads the persisted PostgreSQL catalog, refreshes it on demand after 24 hours and retries failed refreshes after five minutes. A previous snapshot is usable for at most seven days with an explicit stale notice; older data or a missing catalog returns an error. Malformed, empty or unexpectedly small feeds never replace the saved catalog. The purchase endpoint rejects unknown or expired pickup points before debiting rolls. No delivery shipment, shipping tariff or carrier label is created by this selection mechanism.

Run `node --test server/modules/delivery/cdek.test.js server/modules/payments/rolls.test.js` for parsing and request-validation checks. `npm run test:cdek:production` verifies real catalog search, purchase persistence, insufficient balance and idempotency using production PostgreSQL with all fixture writes rolled back. After `npm run build`, `npm run test:cdek:visual` additionally checks desktop/mobile layout, cancellation and lost-response recovery in Chrome; screenshots are written to `/tmp/rollapp-cdek-checks`.

After building, `node scripts/rolls-visual-preview.mjs --rollback-preview` opens a local-only verification server at `http://127.0.0.1:5184/app/rolls`. Two fixture users and their operations exist only inside an uncommitted production PostgreSQL transaction. The server uses the real wallet routes, never authenticates as an existing user, and restricts transfers to the two fixtures. Stop it with Ctrl+C to roll everything back; it also shuts down automatically after ten minutes. This is a UI test harness, not the application server.

## Production architecture

```text
GitHub push to main
  -> GitHub Actions tests and builds linux/amd64 image
  -> GitHub OIDC is exchanged for a temporary Yandex IAM token
  -> immutable SHA image is pushed to Yandex Container Registry
  -> Container Optimized Image VM is updated
  -> Caddy obtains/renews HTTPS and proxies to the Node application
  -> application reads its PostgreSQL password from Lockbox via VM metadata IAM
  -> CI restores the @rollappRFbot Mini App menu and bot commands from a dedicated Lockbox secret
  -> Yandex Managed PostgreSQL stores application data
```

Production URL: [https://роллапп.рф](https://роллапп.рф)

Yandex Cloud resources:

- folder `b1gebpfrhvkd43r38q98`;
- Managed PostgreSQL cluster `c9q73m0flac0ai0kj468`, database `rollapp`, user `rollapp_app`;
- Container Registry `crpvg7pqnbpjl26q93f6`;
- recovered Compute VM `fv4chl6pdb4lnhsj7139`;
- runtime service account `ajers2ngi708sf3i1t4g`;
- CI service account `ajea75b2e3r8kiigmice`;
- database password stays in Connection Manager Lockbox secret `e6qn7uuqpp2jg3krbh4u`;
- Telegram bot token and webhook secret stay in protected Lockbox secret `e6qqi6inhrnvg67mkhhs`;
- static IP `130.193.58.26`; `роллапп.рф` is canonical, while `www.роллапп.рф` and `rollapp.130-193-58-26.sslip.io` permanently redirect to it so authentication stays on one cookie host.

Production was recovered in `ru-central1-d` on 10 October 2026 from the backup
completed on 6 October at 23:18 UTC (7 October, 02:18 MSK). The original resources
in `ru-central1-b` are preserved. The replacement VM uses a 20 GiB HDD, the current
emergency quota; keep disk usage in view before accumulating deployment images.
See [the recovery record](docs/production-outage-2026-10-09.md) for resource IDs,
verification, and deployment-access details.

No long-lived Yandex key is stored in GitHub. The federated credential accepts only the immutable GitHub subject for `rolloutrf/rollapp` on `refs/heads/main`. CI can push to this registry, update this VM, and read only the Telegram deployment secret; runtime can pull images and read the database and Telegram runtime secrets.

## Configuration

Local `.env` variables are documented in `.env.example`. Production non-secret settings live in `deploy/docker-compose.template.yml`; the PostgreSQL password is loaded at runtime by `server/start.js` and never enters the repository, VM metadata, or GitHub Actions.

The server initializes idempotent tables at startup. Production seeding is disabled unless `SEED_DEMO=true` is explicitly set.

### Marketplace offer search

Product wishes can always use the direct Wildberries and Yandex Market
resolvers. AI-assisted search across the wider store set additionally needs an
OpenRouter key. In production, keep that key in Yandex Lockbox under `api_key`,
set `YC_OPENROUTER_LOCKBOX_SECRET_ID`, and grant the runtime service account
`lockbox.payloadViewer`; never put the raw key in Compose or GitHub.

Personal OpenRouter keys require a separate, stable encryption secret of at
least 32 characters. Store it in Lockbox under `encryption_secret`, set
`YC_USER_CREDENTIALS_LOCKBOX_SECRET_ID`, and grant the same runtime access.
Losing or rotating this value without a credential migration makes previously
stored personal keys unreadable. If either AI credential path is unavailable,
the refresh endpoint continues with direct catalogues and reports that fallback
to the client instead of failing the whole search.

Profile settings let each user connect, replace, or disconnect a personal key
and select their own model. Connecting a key validates it with OpenRouter's
read-only `/api/v1/key` endpoint before writing the encrypted value. Model-only
changes preserve the key. The searchable model catalogue comes from
`/api/v1/models` (cached for five minutes); it includes synchronous text models
supporting tools, structured outputs, and a response token limit. Personal model
preferences apply only to requests using that user's key; the server fallback
continues to use `OPENROUTER_MODEL`. No paid completion is made when saving settings.

### Yandex ID login

Yandex ID uses the server-side Authorization Code flow with PKCE S256. The
browser receives only a short-lived, HTTP-only state cookie; authorization
attempts are consumed once from PostgreSQL. When automatic Disk storage is
enabled, its refresh token is encrypted server-side with the per-user credential
secret; the browser never receives it. Otherwise provider tokens are discarded
after profile lookup.
For an existing account, connect Yandex ID in profile settings from an active
Rollapp session. Linking requires control of the Rollapp session and of the
Yandex account. An invitation delivered by email supports
Yandex ID or password registration on the web. The password option is bound
to the original email token and its recipient. Sender-copyable links support
Yandex ID only. Password accounts can sign in and request a reset by email.

To enable phone OTP, Telegram sign-in and demo sign-in, set
`ROLLAPP_LEGACY_SIGN_IN=true` in the server environment and restart.
Each method still requires its own configuration.

Create exactly one Yandex OAuth application named **Rollapp** of type **For user
authentication** with the web platform. Enable login/name, email and
`cloud_api:disk.app_folder` access (avatar may be optional), and register every
exact callback used by Rollapp:

```text
https://xn--80avakiab.xn--p1ai/api/auth/yandex/callback
https://xn--80avakiab.xn--p1ai/api/private-notes/connection/callback
http://127.0.0.1:5172/api/auth/yandex/callback
http://127.0.0.1:5172/api/private-notes/connection/callback
http://127.0.0.1:8090/auth/yandex/callback
```

Local development and the no-database experiment reuse this same client ID;
do not create `Local`, `Disk` or notes applications. Set `YANDEX_OAUTH_CLIENT_ID`
and `YANDEX_OAUTH_CLIENT_SECRET`; the sign-in callback is derived from
`PUBLIC_APP_URL` unless `YANDEX_OAUTH_REDIRECT_URI` is set. In production,
store `client_id` and `client_secret` in Yandex Lockbox and set
`YC_YANDEX_OAUTH_LOCKBOX_SECRET_ID`. The runtime reads those values without
putting the client secret in the compose file. With
`YANDEX_DISK_AUTO_CONNECT=true`, that same Rollapp application also requests
`cloud_api:disk.app_folder` and connects the user's private app folder during
sign-in; a second Yandex OAuth application is not used.

### Backups to Yandex Disk

With `YANDEX_DISK_AUTO_CONNECT=true`, the same consent used for Yandex sign-in
also connects the private Rollapp application folder and immediately queues a
full-account copy. After a successful update, the next one is due in an hour.
**Обновить сейчас** queues an immediate update, and the settings show when Disk
last confirmed the copy. Disabling future updates leaves the latest confirmed
file on Disk; a later Yandex sign-in reconnects and resumes scheduled copies.

The versioned JSON contains the account's saved content, including documents,
wishlists and their groups, planning and notes, contacts, education, health,
profile, conversations the account participates in and account activity.
Uploaded images, PDFs, account files and active stories include the original
bytes in base64 next to their record IDs. The archive includes the current
text of Disk-only personal notes. External media remain URLs. The archive
excludes credentials, operational state, shared catalogues, expired stories
and the Git history bundle. The worker writes `rollapp-latest.json.gz` and
checks its size and SHA-256 before marking the update complete. Data edits
flow from Rollapp into the archive. Editing the archive does not import changes.

Synchronization uses the single Rollapp OAuth grant described in the
[Disk notes integration](docs/yandex-disk-notes.md). Install
[yandex-disk-sync.sql](scripts/sql/yandex-disk-sync.sql) separately on the
verified target, then release the application. Startup verifies the schema
read-only and never creates it during sign-in or deployment. Existing dated
backups are retained. OAuth and file transfer follow the
[OAuth consent](https://yandex.ru/dev/id/doc/ru/codes/code-url) and
[Disk REST API](https://yandex.ru/dev/disk/rest/) documentation.

The isolated [personal-mode experiment](docs/yandex-personal-mode-experiment.md)
uses the same OAuth application but runs without PostgreSQL and keeps its test
profile and note only on the user's Disk. It is not a no-database switch for the
full production product.

### Password recovery

With legacy sign-in explicitly enabled, email/password accounts can request a one-time reset link from `/forgot-password`. Reset tokens expire after 30 minutes, are stored only as SHA-256 hashes, become invalid after one use, and revoke every existing session when the password changes. The request endpoint always returns the same public response for known and unknown email addresses.

In-memory local development can use `EMAIL_PROVIDER=console` and print the reset link only to the local server terminal. That provider is blocked in production and whenever `DATABASE_URL` or `PGHOST` points at persistent PostgreSQL. Automated tests use the test-only provider. Production sends from the verified `noreply@роллапп.рф` Cloud Postbox identity through the VM's short-lived IAM token, without a static mail credential; the runtime service account has the least-privilege `postbox.sender` role. `PUBLIC_APP_URL` must be the canonical HTTPS origin used in reset links.

### Phone login

With legacy sign-in explicitly enabled, a user can sign in with a Russian mobile number previously verified and linked to their account. Unknown phone numbers never create accounts and receive the same API response shape as linked numbers.

The OTP backend supports three provider modes:

- `disabled` (default): the public configuration reports that phone login is unavailable;
- `test`: deterministic delivery for automated tests only and rejected outside `NODE_ENV=test`;
- `yandex`: SMS delivery through Yandex Cloud Notification Service.

Yandex mode obtains a short-lived IAM token from the Compute VM metadata service and calls the CNS HTTP API directly, so no static cloud access key is stored in the app. The VM runtime service account needs the `notifications.publisher` role, an active SMS channel, and a registered authorization-message template/sender. Set `PHONE_AUTH_SECRET` to a random value of at least 32 bytes through the runtime secret mechanism before enabling the provider.

OTP codes expire after five minutes, are single-use, and are stored only as HMAC digests. Full phone numbers and requester IP addresses are also represented by keyed HMAC digests in PostgreSQL; the API exposes only a masked last-four-digit display. Persistent resend, per-phone, per-IP, attempt, and global daily limits protect the SMS quota. See `.env.example` for configurable bounds.

`PHONE_AUTH_SECRET` is also the stable lookup key for linked phone numbers. Rotating it without a planned re-verification migration makes existing phone links unavailable, so keep it in Lockbox, back it up, and rotate it only through an explicit account migration.

### Telegram Mini App

`@rollappRFbot` opens the production app over HTTPS. With legacy sign-in explicitly enabled, the browser sends Telegram's raw `initData`; the server verifies its HMAC signature and freshness before it trusts the Telegram user ID. An existing Rollapp user can explicitly link the accounts. Later bot launches can then create a normal HTTP-only Rollapp session.

Store `bot_token` and an independent random `webhook_secret` in a dedicated Yandex Lockbox secret. Configure its ID through `YC_TELEGRAM_LOCKBOX_SECRET_ID` and grant payload-viewer access to the runtime and CI service accounts. Telegram currently times out in both directions to Yandex Cloud, so production updates are long-polled by the dedicated GitHub Actions worker while the web application and database remain in Yandex Cloud. The worker exchanges GitHub OIDC for a dedicated least-privilege service account that can read only this secret, loads the bot token once, and clears the temporary Yandex IAM token before polling. Neither token is sent to the browser, stored in GitHub, or committed to the repository. Every successful `main` deployment removes stale webhooks and restores the global Mini App menu button and bot commands.
# Вознаграждения за закрытые потребности

Серверный API обеспеченных наград: бизнес резервирует награду из своего баланса, пользователь получает её после подтверждённого результата и семи дней для спора. Отдельного раздела и формы потребностей нет; интерфейс добавления желаний сохранён. Публикации и офферы не создают новые роллы. Вознаграждения — только в роллах; обезличенные хеши квитанций закрепляются через OpenTimestamps/Bitcoin, без кошелька и криптовалюты у пользователя. Обычное создание желания само по себе не запускает бизнес-награду.

Экономика, отдельная миграция, флаг включения, доступы, споры и проверки: [docs/need-rewards.md](docs/need-rewards.md).
