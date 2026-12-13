> **Current customer access (13 December 2026):** Customer OTP login has been replaced with Admin-created SF2027 login IDs and passwords. Follow [CUSTOMER_LOGIN_UPDATE.md](CUSTOMER_LOGIN_UPDATE.md) for migration, account creation and password reset. Earlier SMS setup instructions below describe the previous version.

# Administrator password-only update

The administrator signs in with username/email and password. Customer SMS OTP and employee password login are unchanged. Existing records and passwords are preserved.

For an already configured Supabase project: in Authentication → Multi-Factor, turn OFF “Limit duration of AAL1 sessions” and save, so password sessions are not terminated after 15 minutes. TOTP may also be disabled there since this app no longer uses it. Existing enrolled factors are not deleted by this update. Sign out and back in after deployment. No secret or data migration is required.

# Saradha Finance — free Render + Supabase test deployment

This is a separate hosting copy. Keep your working Desktop/saradha-finance folder and its local Docker database. Nothing in this package uploads or replaces your local customer database.

The hosting copy is prepared and tested locally. It is **not deployed yet**. You need your own Render and Supabase accounts, a new Supabase test project and a private GitHub repository. No passwords, API keys, Auth Tokens, customer records or generated secrets are included.

## 1. Create the two free accounts

Your connected GitHub username is `harikowshick`; reuse that account.

- Supabase: https://supabase.com/dashboard — choose Continue with GitHub, then create a **Free** organization/project named `saradha-finance-demo`.
- Render: https://dashboard.render.com/register — sign up using GitHub and keep the free workspace/service options.

You personally complete account sign-in, verification and any service terms. Do not paste passwords, database URLs containing passwords, API keys or one-time codes into chat. Connect the Render and Supabase apps in ChatGPT afterwards if you want help operating those accounts.

## 2. Create a separate Supabase project

Choose a new empty project, not an existing project containing other applications or real records. Select Singapore for the database region if offered, matching the Render configuration. Create a strong database password and save it privately.

Wait for the project to finish provisioning. In the project's Connect panel, select **Session pooler**, port **5432**, and copy its PostgreSQL URI. The shared session pooler supports IPv4. Do not use the transaction-pooler URI on port 6543 for this package's long-lived connection setup.

Replace `[YOUR-PASSWORD]` with the database password encoded for a URL. An `@`, `#`, `:` or similar character in a password must be percent encoded in the connection URI. Keep the completed URI private.

Find these project settings for Render later:

| Render variable | Supabase value |
|---|---|
| DATABASE_URL | Completed session-pooler PostgreSQL URI |
| SUPABASE_URL | Project API URL, `https://PROJECT_REF.supabase.co` |
| SUPABASE_ANON_KEY | Publishable key or legacy anon key |
| SUPABASE_SERVICE_ROLE_KEY | Server secret key or legacy service_role key; server use only |

All four must belong to the SAME Supabase project. Do not put a database password into either API-key field.

The package runs migrations automatically on app startup and records checksums in `saradha_private.migrations`. Do not separately paste those SQL files into the SQL Editor or apply them through another migration runner. Do not expose `saradha_private` through the Data API.

## 3. Put only this hosting copy in a private GitHub repository

Create a new PRIVATE repository named `saradha-finance-demo` under your own GitHub account. Initialize it with a README if using GitHub's browser file uploader.

Upload the CONTENTS of this extracted `saradha-finance-render` folder so that `Dockerfile`, `package.json`, `render.yaml`, `server/`, `public/` and `supabase/` are at the repository root. Include `.gitignore` and the placeholder `.env.render.example`. In Finder, Command+Shift+. shows dotfiles when needed.

Upload this clean extracted package, not your working Desktop installation. Never upload `.env`, `private/`, `backups/`, a database dump, generated credentials or `node_modules/`. The package intentionally contains none of those.

If you upload the containing folder instead of its contents, Render must use that folder as its Root Directory and Blueprint path. Keeping the listed files at the repository root is simpler.

## 4. Deploy the free Render web service

In Render, connect GitHub and grant repository access only to the private demo repository. Create **New → Blueprint** from that repository and its root `render.yaml`.

Review the resources before creating them: exactly ONE Web Service using the Docker runtime and **Free** compute in Singapore. There is no Render PostgreSQL database, disk, cron service or paid worker in this Blueprint. Do not add paid resources.

Render prompts for the four private project values from step 2. Enter them in its dashboard. The Blueprint generates TOKEN_ENCRYPTION_KEY and SETUP_KEY privately and keeps them stable across deployments.

Other settings are already supplied:

| Setting | Value |
|---|---|
| NODE_ENV | production |
| AUTH_MODE | supabase |
| SMS_PROVIDER | local (disables the direct localhost Twilio adapter; hosted OTP still uses Supabase Auth) |
| HOST | 0.0.0.0 |
| TRUST_PROXY | true for Render's reverse proxy |
| DB_SSL | true with certificate verification |
| DB_POOL_MAX | 3 |
| Health check | /api/health |
| Start command | Dockerfile starts `node server/index.js`; migrations run first |

Render supplies PORT and RENDER_EXTERNAL_HOSTNAME. The app derives the exact HTTPS origin from that hostname; no URL has been invented or hardcoded. If you later attach a custom domain, set APP_ORIGIN to its exact HTTPS origin without a trailing slash.

Automatic deployments are off, so later pushes wait for a deliberate manual deployment. The first Blueprint deployment runs immediately. Keep the generated encryption key stable; changing it invalidates encrypted provider sessions. Keep SETUP_KEY private; it permits creating the first Admin only on a fresh database.

### If a database certificate error appears

Keep TLS verification enabled. Download the server CA certificate from Supabase Database settings. Add its complete PEM text to a multiline Render environment variable named DB_SSL_CA_PEM and redeploy. The app trusts that CA alongside Node's system roots and checks the hostname. Do not set NODE_TLS_REJECT_UNAUTHORIZED=0 or rejectUnauthorized=false.

Connection-string SSL switches are removed before the explicit verified TLS options are applied, so `sslmode=no-verify` in a copied URI cannot turn verification off. A full TLS handshake was tested locally using a temporary test certificate; the actual project certificate and connectivity still need live verification.

## 5. Configure hosted authentication

In Supabase, enable email/password authentication for Admin and employees, phone authentication for customers, with password-only login for Admin. Set the Auth Site URL to the actual HTTPS URL returned by Render.

For customer testing you have two options:

- **No SMS for listed demo numbers:** configure Supabase's Test Phone Numbers and OTPs with an expiry date and a code that you choose privately. Enter each mapping with country code, without `+` or spaces, in the dashboard's requested format. Supabase requires an SMS provider configuration even when it skips sending to mapped test numbers. Keep demo customer numbers limited to those mapped test numbers.
- **Real SMS:** configure your Twilio Verify trial in Supabase's Phone provider settings, entering the Account SID, Verify Service SID and rotated Auth Token privately there. Trial recipients still need provider verification. Real SMS is not promised permanently free and can consume trial units.

The Desktop Enable SMS OTP command configures ONLY your Mac's local container. Do not run it for Render or copy private/twilio.env into GitHub. Hosted authentication and SMS settings belong in the separate Supabase project. Never switch the existing local database to hosted auth mode as a shortcut.

For fixed test numbers, enter the code you configured on the website; the hosted website does not display a sample code. Anyone who knows a fixed demo code can enter that demo account. Use sample data, keep a short test expiry and remove the test mappings before a real launch. An unlisted number may trigger the configured SMS provider and its restrictions/charges.

## 6. Create a new hosted Admin and sample records

After Render reports a successful deployment, open its actual HTTPS URL. It should show Create your administrator.

Privately reveal SETUP_KEY in Render's Environment page and enter it on the setup page. Choose a new hosted Admin username, your own staff email and a strong password. Sign in with your username/email and password. No authenticator code is required.

Your existing local usernames/passwords do not automatically become hosted accounts. Create a demo employee through Admin → Account & access, then a sample customer using one configured test phone. Assign the employee, create a sample loan, and test a collection and matching customer receipt. Do not upload real customer records during this free test.

Verify before sharing the demo:

1. Admin signs in with username/email and password and can create/edit permitted records.
2. Employee sees only assigned customers, collections and receipts; no Admin controls or Trash access.
3. Customer OTP opens only that customer's loans and receipts.
4. Employee password reset expires, forces a different personal password and revokes old app sessions.
5. Unpaid/inconsistent records cannot be deleted; Financial checks reports older exceptions.
6. Settled eligible records can be deleted/restored within the server-enforced 30-day window.
7. Printed schedules/receipts and stored financial totals match.
8. A manual redeployment retains the same hosted database records and still permits sign-in.

Hosted Auth, SMS and the actual Supabase/Render network path are not considered verified until these live checks succeed.

## 7. Free-service limits and recovery

Render Free sleeps after inactivity and has a startup delay on the next visit. Its local files are ephemeral, so this app stores business data in Supabase, not the Render container. The local Compose `backups` container does not run on Render. Do not expect dumps saved inside a free web container to survive restarts.

Supabase Free may pause after inactivity and does not provide the paid plan's automatic backup feature. Keep this project for disposable sample data. You can download financial JSON from Admin → Data & backups, but that export excludes authentication/accounts and is not full-system recovery. Complete PostgreSQL and Supabase Auth/configuration recovery must be designed and tested before real business use.

The app runs contact-retention maintenance at startup and hourly while awake. A sleeping or paused free service cannot guarantee an exact 30-day cleanup time; work resumes on the next successful startup/cleanup. The usual safeguards for unpaid/inconsistent loans remain.

Billing and usage limits are controlled by each provider. Review dashboards before adding payment methods or upgrading. SMS charges are separate from hosting.

## Validation completed for this package

For this update, 57 PostgreSQL/HTTP checks passed, including hosted password-only Admin login (simulated provider with real HTTP/database sessions), expiry and CSRF enforcement, database identity isolation, employee password reset, customer OTP and financial controls. The optional TLS handshake test was skipped because this test server did not enable TLS; SSL configuration checks passed. Prior migrations remain unchanged and migration 008 updates the Admin login policy. Live hosted password-only login still requires verification after deploying this commit and changing the Supabase AAL1 session setting.

## Official references

- Render setup: https://render.com/docs/your-first-deploy
- Render Blueprint: https://render.com/docs/blueprint-spec
- Free Render limits: https://render.com/docs/free
- Supabase connection and TLS: https://supabase.com/docs/guides/database/connecting-to-postgres
- Supabase phone tests: https://supabase.com/docs/guides/auth/testing-auth-flows
- Supabase phone providers: https://supabase.com/docs/guides/auth/phone-login
- Supabase backups: https://supabase.com/docs/guides/platform/backups
