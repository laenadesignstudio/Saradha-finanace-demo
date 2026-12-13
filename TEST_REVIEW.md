# Test the customer login update on your Mac

1. Open Docker Desktop and wait for **Engine running**.
2. Download the ZIP for the `customer-login-sf2027` branch, extract it, and rename the extracted folder **Saradha-Review**. Keep this new folder on your Desktop, separate from the existing saradha-finance folder.
3. Open Terminal and run:

   ```bash
   bash "$HOME/Desktop/Saradha-Review/Start Review.command"
   ```

4. Wait for **Review ready**, then open **http://127.0.0.1:8081**. The initial image download/build needs internet access and can take a few minutes.

## Sample logins

| Portal | Login ID | Password |
| --- | --- | --- |
| Admin | review.admin | ReviewAdmin-2027! |
| Employee | review.employee | ReviewStaff-2027! |
| Customer one | SF20271 | ReviewCustomer-2027! |
| Customer two | SF20272 | ReviewCustomer-2027! |

These are public sample credentials for a disposable local review only. The new folder uses its own Docker project, its own database volume, and port 8081. The database is not published to a host port. No existing database, Supabase account, Render service or website is updated. Do not enter real client records into this sample workspace.

## Try these checks

- Customer: use SF20271 and confirm customer one sees their own loan and receipt. Sign out, then use SF20272 and compare the second customer's separate loan.
- Admin: open Admin panel → Account & access and inspect the generated login IDs.
- New login: add a sample customer in Customers, then open Admin panel → Account & access → Create account → Customer. Choose that record and set/confirm its password. The generated ID is SF2027 followed by that customer's numeric ID. Sign in through Customer with the new ID and password.
- Forgotten password: Admin selects Reset password, confirms identity and records a reason. Set a temporary password, sign in as that customer and change it. Temporary passwords expire after 30 minutes; use a different password of at least 12 characters. Existing sessions end after reset.
- Employee: sign in and inspect their assigned customer records and collection screen. Employee cannot create login accounts or reset passwords.
- Existing design, loan rules, receipt screens and the separate Admin contact-number verification flow are preserved. Customer sign-in itself no longer sends OTPs.

The review uses local authentication. Hosted Supabase password login still needs a live check before deployment. An Admin contact-number change in this local review uses the development verification code; it does not send real SMS.

## Stop and restart

Run `bash "$HOME/Desktop/Saradha-Review/Stop Review.command"` to stop only this review. Its test data stays in the review volume. Start again using the same Start Review command and folder. The launcher does not overwrite existing review passwords; if you changed a sample password, use your new password.

If setup is interrupted before all sample records are created, Admin can finish creating them manually. If port 8081 is already in use or a command fails, share the error text without private keys. Do not run volume-deletion commands against your original installation.
