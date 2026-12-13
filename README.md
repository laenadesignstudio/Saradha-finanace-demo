> **Current customer access (13 December 2026):** Customer OTP login has been replaced with Admin-created SF2027 login IDs and passwords. Follow [CUSTOMER_LOGIN_UPDATE.md](CUSTOMER_LOGIN_UPDATE.md) for migration, account creation and password reset. Earlier SMS setup instructions below describe the previous version.

# Render + Supabase hosting copy

Start with [START_HERE.md](START_HERE.md). This is a separate online test project; keep your existing local installation. The included render.yaml selects one Free Docker web service and external Supabase settings. It does not create an online deployment without your account setup.

This hosting copy accepts Render's generated 32-byte base64 secrets as well as the original hexadecimal format, derives the public HTTPS origin, limits database connections, supports a PEM CA environment value, preserves verified TLS even when copied connection URLs contain SSL switches, and preserves identity-based database RLS access checks. For the password-only update, 57 PostgreSQL/HTTP checks passed and the optional TLS handshake test was skipped because this test server did not enable TLS. Live hosted login still needs verification after deployment.

The detailed existing feature documentation below also covers local Docker workflows. On Render, use START_HERE.md for deployment, authentication and backup limitations. The Desktop Compose backup service and localhost Twilio setup do not run on Render.

---

# Saradha Finance

Node.js, PostgreSQL and the approved Tamil/English Admin, Employee and Customer interface. The application saves records in PostgreSQL. Local development uses server-managed sessions, staff passwords and on-screen development customer OTPs. Hosted authentication uses Supabase Auth, an SMS provider and administrator password login.

## Start on your Mac

1. Install Docker Desktop from https://www.docker.com/products/docker-desktop/ and open it.
2. Extract the ZIP and keep the `saradha-finance` project folder in a permanent location.
3. Open Terminal in that folder and run `bash "Start Saradha.command"`. Double-clicking the command file also works where macOS permits it.
4. The first run downloads the Node.js and PostgreSQL images, builds the application, creates a private `.env` configuration and starts the website, database and hourly backup service.
5. Open http://localhost:8080. Enter the installation key shown in Terminal, choose your administrator username and a password of at least 12 characters, then sign in. The key is also stored as `SETUP_KEY` in `.env`.

Use `localhost` consistently. The local origin setting is `http://localhost:8080`. Database tools on your Mac can connect at `127.0.0.1:5433`, database `saradha_finance`, user `saradha_app`, using `POSTGRES_PASSWORD` from `.env`.

The PostgreSQL volume and `.env` contain the state needed for future starts. Run the same command to resume. Run `docker compose stop` to pause. Editing source files followed by the start command rebuilds the application while retaining the PostgreSQL volume. Ports 8080 and 5433 must be available.

## First working workflow

1. In Admin → Admin panel → Account & access, create an employee account with its own password.
2. In Customers, add a customer and assign that employee. Saving creates the customer and their passwordless OTP login together. A mobile number cannot belong to another active customer login.
3. In New Loan Entry, create the customer's loan and review the payout and schedule.
4. Customer access is ready automatically. Account & access lets Admin review or disable it. Existing customers without logins gain one when their customer record is edited and saved. Saving an existing disabled account never re-enables it; only Admin can do that.
5. Sign in through the separate Employee section, open Monthly Collection, choose the month and record a received payment.
6. Open the Customer section, enter the registered mobile, use the displayed local development OTP and open My receipts. The same payment and updated balance appear there.

The default rules are a 16% upfront deduction, 10 monthly instalments, and a due date on the fifth starting the following month. A ₹50,000 loan pays out ₹42,000 and has ten ₹5,000 instalments. Updating defaults changes new loans. Existing loans retain their saved terms and schedules.

Employees can read and update assigned customers and record their collections. Admin controls loans, assignments, accounts, rules, early closure, payment corrections, Admin-only Trash and backups. Customer accounts can read their own records, schedules and receipts. Receipts and schedules have printable views supporting the browser's Save as PDF.

## Local development with Node.js installed

Use Node.js 22.12 or later and PostgreSQL 17. Run `npm ci`, then `npm run configure`. This creates `.env` if it is absent. Start a PostgreSQL server and set `DATABASE_URL` to its connection string. Run `npm run db:migrate` and `npm run dev`. Keep `APP_ORIGIN`, the browser address and `PORT` consistent.

`npm start` also applies pending versioned migrations before serving the website. `.env.example` lists configuration fields. The application reads environment variables on a hosting platform as well.

## Move to Supabase and website hosting

Use a separate Supabase project for testing the hosted connection before switching the live application.

1. Create a Supabase project in the client's account. Obtain its server PostgreSQL connection string, project URL, publishable/anon key and server service-role key.
2. On a trusted development machine or deployment job, set `DATABASE_URL` to the new project's database. Set `DB_SSL=true` and, when required by the database certificate, supply its CA file through `DB_SSL_CA`. TLS certificate verification stays enabled.
3. Run `npm run db:migrate` against that empty project. The application uses one migration runner and its checksum ledger in `saradha_private.migrations` for both local and hosted databases. Keep applied SQL files unchanged and add a new migration file for later changes. Use this runner consistently instead of separately applying the same files through another migration tool.
4. Enable Supabase email/password authentication for staff and phone authentication for customers. Configure the SMS provider and test delivery to your own test phone. Customer creation is controlled through Admin. Customer sign-in requests use `shouldCreateUser: false`.
5. Deploy the Node application using its Dockerfile or `npm ci` followed by `npm start`. Configure `NODE_ENV=production`, `AUTH_MODE=supabase`, an HTTPS `APP_ORIGIN`, `HOST=0.0.0.0`, `DATABASE_URL`, `TOKEN_ENCRYPTION_KEY`, `SETUP_KEY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`. Supply secrets through the host's private settings. Use a host providing HTTPS and HTTP-to-HTTPS redirection.
6. Create the hosted administrator using an email and password. Administrator login uses the password without an authenticator. Turn off the Supabase “Limit duration of AAL1 sessions” setting for password-only sessions.
7. Create employee accounts with their staff email addresses. They can sign in using their chosen username, mapped on the server to their Supabase email. Create customers through the Customers section; their linked OTP accounts are created automatically.
8. Test all three roles, SMS delivery, receipt printing, backup recovery and an update deployment before entering business records.

Local passwords and local sessions are stored separately from Supabase Auth. Moving local financial records to the hosted application uses the financial export/import below, followed by creating the hosted staff and customer accounts and reassigning employees. This avoids treating local test credentials as hosted credentials.

For a full local Supabase Auth stack, run the official Supabase CLI stack in a separate development project and configure this application's database and Auth connection values. Apply the application migrations using the same application runner. Local plain PostgreSQL development is the default included startup path.

## Financial imports and previous versions

Admin → Data & backups downloads a versioned financial JSON containing customers, original loan terms, schedules, payments and voided receipt history. It excludes authentication secrets and account records. Import accepts this format and financial JSON exported by `Saradha_Finance_Client_Prototype.html`.

Import requires an empty financial workspace and runs inside one transaction. Customer, loan, instalment and receipt IDs are preserved, including the associated printed reference numbers. Invalid receipts or mismatched payment allocations roll back the whole import. Employee assignments and staff accounts are configured separately after transfer. For imported customers, edit and save each customer record to create its OTP login. Older activity history is not included. Only the import path accepts fictional numeric prototype phone numbers; real customer phone numbers must be valid before enabling hosted SMS sign-in.

For the earlier MySQL database package, export records into the supported financial JSON format before transfer. MySQL SQL dumps require a separate conversion and cannot be imported into PostgreSQL directly. Preserve the original backup while checking transferred totals and receipts.

Pause record entry during a final transfer. Compare customer and loan counts, remaining balances and receipt references before resuming use on the new website.

## Backups and recovery

The included local Compose setup runs a full PostgreSQL backup immediately after application startup and every hour thereafter. It keeps automatic and manual database dumps for seven days under `backups/`; its hourly cleanup also handles legacy manual dumps. Cleanup runs only while the backup service is running. Review its status with `docker compose logs backups`. Run `bash scripts/backup-local.sh` for an additional manual backup.

A local backup in the same computer helps with accidental changes. Keep an additional encrypted copy on a separate destination to recover from loss of the computer. Protect `.env`, its encryption key, full database backups and the local computer's disk. Enable your operating system's disk encryption. Backups and filled secrets are excluded from the ZIP and version control.

To test recovery, create an empty recovery database, then use `pg_restore --no-owner --no-acl --dbname=RECOVERY_DATABASE_URL path/to/backup.dump`. Keep the original database while validating the recovered records. For a complete server recovery, retain the corresponding application configuration and encryption key separately from the database export. Supabase Auth also has provider configuration and identities that need to be included in the hosting recovery plan.

Before launch, configure hosted automatic backups, retention and any required point-in-time recovery, and perform a restore drill. Supabase plan backup features vary. Uploaded files, if introduced later, require their own backup plan.

## Making future changes

- Business name, branch, receipt text and new-loan defaults are editable in Admin.
- `public/assets/` contains the existing interface, translations and browser API adapter.
- `server/domain.js` contains the customer, loan and collection rules.
- `server/auth.js` contains session, local-auth and Supabase Auth integration.
- `server/backup.js` contains financial import/export validation.
- `supabase/migrations/` contains versioned PostgreSQL schema changes.
- `compose.yaml`, `Dockerfile` and environment variables control startup and hosting.

Use sample data in development. Review changes in version control, run the relevant checks, back up the database, then deploy the tested version. Database changes that remove or reinterpret existing information require a migration and recovery plan. Review dependency/security updates and backup failures as part of ongoing maintenance.

## Security behaviour implemented

- Backend role and customer-assignment checks on every data operation, with read-only Supabase RLS policies as an additional control for authenticated Data API reads.
- Customer identity and staff roles come from server-controlled profiles. Users cannot set their own role through sign-in metadata.
- HTTP-only, same-site session cookies, server-stored session-token hashes, CSRF tokens and origin checks for mutations.
- Staff passwords hashed with scrypt in local mode. Hosted passwords are handled by Supabase Auth.
- Administrator login uses the password in Supabase mode. Local password/OTP development mode is refused in production.
- Hosted provider session tokens encrypted with AES-256-GCM on the server. Database and service-role credentials are kept server-side.
- Customer OTP expiry, attempt and resend limits, challenge consumption and invalidation after phone changes.
- Disabled accounts and changed staff passwords invalidate existing application sessions.
- Collection amounts come from saved instalments. Transactions and row locks prevent two requests from paying one instalment twice.
- Payments retain correction and audit history. Voiding a receipt reopens its linked instalments and retains the original receipt allocations.

The Node backend uses a trusted server database connection, which can bypass RLS. The backend permission checks remain essential. Supabase browser/Data API roles receive scoped SELECT permissions and no direct financial mutation permissions.

## Verification and remaining deployment checks

All 52 checks passed against real PostgreSQL and HTTP requests. Earlier browser checks verified loan creation, employee collection and the matching customer receipt. A full PostgreSQL custom-format dump was restored to an empty database; customer, loan, payment and allocation counts and payment totals matched, and both databases retained their records after restarting PostgreSQL.

The supplied automated integration test uses real PostgreSQL and HTTP requests. It checks installation, local login, CSRF, staff/customer permissions, loan amounts and dates, simultaneous payments, OTP attempts and expiry-related state, RLS, rule changes, foreclosure/void, session invalidation, financial export/import and audit history.

Run with `TEST_DATABASE_URL` pointing to a dedicated database whose name ends in `_test`, using a test role permitted to create temporary databases. `npm test` creates isolated databases for the run and removes them afterwards.

The Docker Compose path must be verified with Docker Desktop on your Mac. The Supabase Auth adapter, real SMS delivery, hosted administrator login and the production deployment require testing with your own configured Supabase project and provider. No hosting account or live SMS service is configured by this package.

Official references

- https://supabase.com/docs/guides/auth/phone-login
- https://supabase.com/docs/guides/auth/auth-mfa/totp
- https://supabase.com/docs/guides/database/postgres/row-level-security
- https://supabase.com/docs/guides/platform/backups
- https://node-postgres.com/features/transactions

Customer OTP update: the API now creates a customer record and its login in one transaction, including for employee-created customers. Integration checks cover immediate OTP sign-in, duplicate mobile submissions, disabled-account preservation, legacy records and rollback after simulated hosted provisioning failures. Live Supabase provisioning remains unverified.

## Admin deletion and 30-day restore

Admin can Delete customers from Customers, loans from the Admin panel portfolio, and employees from Account & access. Customer and loan deletion is blocked while any related instalment is unpaid or its schedule total differs from principal, including separately hidden loans. Every allowed deletion requires confirmation and moves the record to Admin panel → Trash. Employees and customers have no delete, restore or Trash permission. The owner Admin account cannot be deleted.

Trash shows the deletion date, deleting administrator and exact restore deadline in Indian Standard Time. Restore is available for 30 days (720 hours) after deletion and is enforced on the server. Expired financial records remain hidden and retained. Expired customer contact details and login identities are retired by the cleanup process described below. There is no Empty Trash action.

Deleting a customer hides their linked loans, collections and receipts and revokes customer sessions and pending OTPs. Restoring the customer brings back linked financial records unless a loan was separately deleted. Separately deleted loans keep their own deadline; restore their customer first. Deleting a loan hides its schedule, collections and receipts but preserves the original records, allocations and IDs for restoration. Dashboard totals and normal financial lists exclude hidden records.

Deleting an employee revokes access immediately. Existing assignments and collection attribution are preserved. Restored staff must sign in again. Previously disabled accounts remain disabled after restoration. Customer numbers stay reserved during the 30-day restore window and until identity cleanup succeeds. Deleted staff usernames remain reserved.

Payments use the existing Void action for accounting corrections, preserving receipt history. Individual receipt deletion is not added. Financial JSON backups include trashed customers, loans and their original deletion times, so importing cannot reset restore deadlines. Staff accounts, including deleted staff, require the full PostgreSQL backup for recovery. Normal permission and RLS checks exclude trashed data. Only Admin can view Trash.

The added 202611220002_trash.sql migration leaves the original migration unchanged. Tested upgrades retain existing customers, principal amounts and credential hashes. All 52 automated checks pass, including role restrictions, linked data visibility, server deadlines, staff access revocation, concurrent requests, backup round trips and upgrading an existing schema. Browser testing verified loan deletion, the Trash deadline and restoration to the original balance using synthetic records. Docker Desktop and hosted Supabase still need validation on the target installation.

## Individual loan terms

New Loan Entry includes Loan term (months), prefilled from the global Loan Rules default. Admin may choose 1–60 whole months for that new loan. The live preview, saved repayment schedule and loan details use the selected term. It does not update the global default, customer records, or any previous loan. Leaving the API field omitted uses the global default; an explicitly blank or invalid term is rejected. The final instalment absorbs any paise rounding so the total matches the principal exactly.

The default deduction percentage is unchanged by the selected term; this feature does not add a duration-based interest formula. Existing-loan restructuring is not included. Browser testing verified the 12-month preview and saved schedule, and 52 automated checks passed, including terms 1/12/60, invalid inputs, unchanged defaults and existing schedules, role permissions and preview/server agreement.

## Expired customer contact details and phone reuse

Customer deletion is restorable for 30 days. For records with settled, consistent loans, at or after the deadline cleanup removes the old customer name, phone, address and identity reference from live customer data and replaces the name with Deleted customer #ID. It disables and pseudonymizes the linked customer profile, clears sessions/challenges/credentials and replaces its Auth identifier. Financial records, receipts, payment allocations, customer IDs and their relationships remain preserved. Deleting only a loan does not release an active customer's number. Staff-account retention is separate and unchanged.

In hosted Supabase mode, the old Auth identity must first be deleted successfully. A missing identity (404/user_not_found) is safe on a retry. Other provider errors leave cleanup pending and keep the number reserved. Trash shows reserved, financial-review-blocked, pending, due or released status; Admin can use Run customer cleanup to retry. This action confirms removal of expired contact details. Failed automatic cleanup retries after a five-minute backoff. Actual Supabase deletion and real SMS still need testing on the client's configured project; tests use simulated provider responses.

The server runs cleanup on startup, then hourly while running, in bounded batches. A customer save or OTP request also triggers targeted cleanup for that number. Therefore the number becomes reusable at the first successful cleanup after day 30, rather than at an exact clock instant while the server is offline. For a large backlog or a separate trusted scheduler, run:

node --env-file-if-exists=.env scripts/retire-customers.js

The CLI exits unsuccessfully if provider cleanup remains pending. Administrators should monitor pending rows and server/job logs. Do not switch a live database between local and Supabase auth modes to force cleanup.

When a number is reused, the new customer receives a new customer ID and login identity. It is never rebound to the old customer's financial records. Old application sessions and provider JWT identity mappings cannot read the new account. The old record cannot be restored or re-enabled through the app after retirement. Small hashed authentication attempt records expire after a day and are swept by cleanup.

Financial JSON exports preserve deletion/release markers. Importing an expired customer from an older financial JSON anonymizes its contact details if all loans are settled, since financial imports contain no Auth identities. Previously retired records remain anonymous. Expired records with unpaid loans retain their existing contact details for Admin financial review. Imports with schedule totals that differ from principal are rejected transactionally. This prevents expired marked records from regaining contact details through that import route. Full database recovery needs retention cleanup before returning to service and review of any deletions made after the backup snapshot.

Backup copies and downloaded exports are separate from live data. The local backup container removes matching manual and automatic dumps older than seven days on its hourly pass, including legacy manual backups; this may retain pre-cleanup details for up to another retention cycle. Downloads, PDF copies, manually copied/off-site backups, and hosted database/Auth backups cannot be erased by this application. Their owners must set and enforce separate retention rules. This feature does not promise erasure from every historical copy.

The manual backup script now uses a portable macOS-compatible temporary filename and accepts an optional project directory. Its temporary reservation and partial file are cleaned on exit. Installer backup runs from the fixed bundled script before replacing existing application files.

Fifty-two database/API checks pass, including number reuse isolation, 29-day preservation, irreversible expiry, concurrent retirement, simulated hosted cleanup failure/retry, sanitizing old marked financial exports and real server-startup cleanup. Portable backup and seven-day file cleanup tests also pass. Browser checks verified the financial exception report, a balanced schedule correction that clears its exception, and the Admin mobile approval form. Docker Desktop execution and live hosted-provider deletion remain deployment checks.


## Financial controls update

Admin panel → Financial checks lists older hidden balances and schedules whose instalment total differs from principal. No historical amount or deleted record is silently changed. Review the schedule or restore eligible records from Trash. If a previous version already erased contact details, this update cannot reconstruct them or safely assign them to a reused number. Resolve expired hidden debt using original business records and a reviewed recovery procedure; do not create replacement receipts to disguise a difference.

New customer/loan deletion is blocked for unpaid instalments or an inconsistent schedule, even if all saved instalments are marked paid. Retirement also preserves existing contact details in those cases. This is a financial safeguard, not a legal retention policy. Old financial records remain retained.

Admin can change an unpaid instalment's date. An amount change requires a reason and adjusts the last other unpaid instalment so all instalments still sum to the original principal. The balancing amount must remain positive; paid instalments and receipts cannot be edited. A sole unpaid instalment must equal the exact remainder. Corrections and reasons appear in Activity. Collection and foreclosure are blocked for inconsistent schedules until Admin repairs the difference. This feature does not add debt write-offs, principal changes or full existing-loan restructuring.

Existing customer mobile numbers are read-only in the ordinary edit form. Admin uses Customers → Change mobile, confirms the existing customer's identity, records a reason, then verifies an OTP sent to the new number. Employees cannot request or approve that change. Keep reasons free of personal identifiers: arbitrary audit notes and external copies are not covered by automatic contact-field anonymization.

The verification lasts five minutes with at most five attempts and is bound to the requesting Admin session and unchanged customer account. The original number and login remain unchanged until verification succeeds. Success retains the customer/profile IDs and loan ownership, replaces the Auth identity and revokes existing customer sessions/challenges. Disabled accounts stay disabled. Local development displays a test OTP; production requires the configured SMS service. Hosted verification requires the exact newly created unconfirmed Auth identity. Old and abandoned temporary provider identities are deleted through a retry queue; identities currently mapped to profiles are protected from that queue. Admin Trash shows outstanding provider cleanup, and Run customer cleanup retries it. Startup/hourly cleanup also expires abandoned requests; the maintenance CLI exits unsuccessfully when identity cleanup remains pending.

All 52 PostgreSQL/HTTP checks pass, including server-side role restrictions, unpaid and inconsistent deletion guards, balanced EMI corrections, legacy hidden-debt retention, session-bound phone verification, expired/wrong codes, and simulated hosted identity replacement and cleanup retries. Live Supabase SMS, recovery and Docker Desktop startup still need testing on the actual deployment. No hosted service is configured by this archive.


## Employee forgotten-password recovery

Admin panel → Account & access → Reset password is available for active employees only. Admin verifies the employee's identity, enters a reason without personal identifiers, and sets and confirms a strong temporary password of 12–128 bytes. Share it privately with the verified employee. It is not saved in Activity or returned by an API. In local mode only a salted scrypt hash is stored; hosted mode sends the password to Supabase Auth over the server connection.

The reset immediately revokes existing application sessions and restricts the account. The temporary password expires 30 minutes after a successful reset. On signing in, the employee sees My account and must enter the temporary password and choose a different personal password before viewing or modifying business records. The backend enforces that restriction on all workspace APIs, and the RLS current-profile helper excludes restricted accounts. A successful personal password change clears the restriction, revokes application sessions again and requires a fresh sign-in. Customer assignments, loans and collection attribution remain unchanged. Expiry requires a fresh Admin reset; it does not unlock access automatically. There is no automatic email/SMS reset service and no employee self-service reset link. The employee sign-in screen explains how to contact Admin.

Admins cannot use this employee flow to reset the owner or customer account, enable a disabled account or restore a deleted employee. Admin and per-employee reset limits and password-change limits apply. Requested and completed resets are audited without password values. If a hosted provider response fails or is uncertain, the previously committed restriction remains and Admin must retry. Account changes racing with a reset are checked before updating credentials. This does not recover a forgotten owner Admin password.

52 database/HTTP checks pass, including forced password change, expiry, old-session rejection, role checks, RLS restriction, no passwords in reset audit entries, disabled/deleted account rejection and simulated provider failure/retry. Browser verification confirmed the Admin reset form and the restricted employee password screen. Hosted reset responses were simulated; live Supabase password recovery and token revocation behaviour still require deployment validation. This app revokes its own sessions; already issued provider access tokens are governed by provider expiry/revocation settings. Do not distribute service-role keys or production tokens to employees.


## Twilio Verify SMS trial on the existing local installation

This optional adapter keeps AUTH_MODE=local, the existing PostgreSQL database and local staff passwords. It is restricted to a loopback APP_ORIGIN and is refused in production or with Supabase Auth. It is not a hosted-auth migration. Hosted SMS still uses Supabase's configured SMS provider.

After applying the complete SMS package, run `bash "$HOME/Desktop/saradha-finance/Enable SMS OTP.command"` in Mac Terminal. Enter your Twilio Account SID, Verify Service SID, verified Indian test number and NEW rotated Auth Token at the prompts. Token input is hidden and is not part of shell history. Setup stores it in private/twilio.env (0600, directory 0700) and creates a managed compose.override.yaml to pass those variables to the app container. The base .env, compose.yaml, database and staff logins remain. Generated credentials/override files are excluded from Git and Docker build context, backups of replaced source and the downloadable package. This file is protected by filesystem permissions, not encryption; trusted local administrators and Docker administrators can read container settings. Do not share private/twilio.env, docker inspect output or expanded docker compose config output.

The setup helper refuses to replace any unrecognized Compose override, including an existing .yml override. Such installations require a reviewed merge. It checks Docker configuration without printing expanded credentials and recreates only the app container. If startup fails, it reports failure without reverting to sample OTP automatically. To intentionally return to local sample OTP mode, run `bash "$HOME/Desktop/saradha-finance/Disable SMS OTP.command"`. This removes saved Twilio credential values from the managed env file, recreates the app and invalidates pending SMS challenges by provider mismatch. It does not erase earlier shell history, disk snapshots or tokens copied elsewhere. Keep this development configuration local.

Setup does not send an SMS. Register the same test phone under Customers (or use its existing record), then open http://localhost:8080/user/login/ and request an OTP. Twilio trial recipient verification is still required. Only allowlisted numbers can trigger SMS; the helper initially allows the one number entered. The backend supports 1–5 verified Indian numbers configured as a comma-separated TWILIO_ALLOWED_PHONES list. Do not use real client records for a trial.

The default cap is ten attempted sends per Indian calendar day across customer login and Admin mobile changes. TWILIO_DAILY_LIMIT accepts 1–50. A database reservation occurs before each external request; failed/uncertain sends also consume this local allowance. It bounds app calls, not charges or messages sent independently through Twilio Console/curl. Account-level trial units, provider limits, available credit and carrier delivery still govern operation. SMS is not promised permanently free.

OTP requests bind the local HttpOnly challenge cookie to the customer, phone, provider and exact Twilio Verification SID/service. Twilio must report approved for that same SID, recipient, service, account and SMS channel before a customer session is created. App proof validity is five minutes with five wrong-code attempts and existing resend/IP limits. Twilio may resend the same unexpired provider code; the UI does not promise a different code each time. Mode/service changes invalidate incompatible pending proofs. Successful proof is consumed, and customer sessions remain scoped to their original record. Send/check failures never expose or accept a local sample OTP. Unknown numbers send no SMS. Disabled/deleted customer records cannot sign in. Admin-approved new-mobile verification also uses SMS in this mode, retaining the existing identity approval and session-binding controls.

Twilio requests use HTTPS, reject redirects and time out after 15 seconds. Raw provider error text and response bodies are not returned or logged; safe numeric Twilio error codes may be shown. Tokens never appear in public config or OTP responses. The server sends the recipient phone number to Twilio only for a requested verification, and sends the entered code when checking it. Twilio maintains its own message/verification records under its retention policy; local contact cleanup cannot erase those provider logs.

52 real PostgreSQL/HTTP checks pass, including simulated Twilio requests, exact identity binding, replay rejection, wrong codes, expiry, provider errors, no sample fallback, provider-mode changes, atomic daily caps, account scoping and Admin mobile-change verification. The interactive configuration helper was tested for hidden token entry, permissions, preserving configuration, invalid inputs, startup failure, disabling and custom override conflicts. Browser review confirmed the SMS-mode sign-in instructions. App-to-live-Twilio delivery and verification still need the user to enter their rotated token and test on their Mac. No live token is included and no real SMS was sent by this validation.

Official adapter references: https://www.twilio.com/docs/verify/api/verification and https://www.twilio.com/docs/verify/api/verification-check
