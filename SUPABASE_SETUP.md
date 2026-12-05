# SADify Supabase Setup Guide

Follow these steps to configure Supabase for **SADify** with **Public Registration + Admin Approval (100-User Cap)**, **Email OR Mobile Number + Password Login**, and **Admin-Assisted Temporary Password Reset**.

---

## 1. Create a Free Supabase Project
1. Sign in at [supabase.com](https://supabase.com) and create a new project (e.g., `sadify-prod`).
2. Copy your **Project URL** and **Anon / Public Key** from **Project Settings → API**.
3. Create `.env` from `.env.example`:
   ```env
   VITE_SUPABASE_URL=https://YOUR_PROJECT_ID.supabase.co
   VITE_SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY
   ```

---

## 2. Configure Supabase Auth (No Email OTP / No SMTP Required)
1. Open **Authentication → Sign In / Providers** in the Supabase Dashboard.
2. Keep **Allow new users to sign up** **ENABLED** (so new members can submit registration requests from the Register tab).
3. Under **Email Provider**, turn **OFF** **Confirm email** (so registration completes without email OTP verification or SMTP delivery, while immediately locking new accounts in `status = 'pending'` until Admin approval).
4. Keep custom SMTP disabled — SADify uses Admin-assisted temporary passwords instead of email OTP or email reset links.

---

## 3. Run Database Migrations
Open **SQL Editor** in the Supabase Dashboard and run all nine migrations in order:
1. `supabase/migrations/001_initial_schema.sql`
2. `supabase/migrations/002_registration_approval.sql`
3. `supabase/migrations/003_100_users_and_otp.sql`
4. `supabase/migrations/004_song_language.sql`
5. `supabase/migrations/005_song_requests.sql`
6. `supabase/migrations/006_user_activity_analytics.sql`
7. `supabase/migrations/007_email_verification_rls.sql`
8. `supabase/migrations/008_offline_listening_analytics.sql`
9. `supabase/migrations/009_remove_otp_and_temp_password.sql`

*(If `001`–`008` are already applied in an existing live project, only run `009_remove_otp_and_temp_password.sql` — do not reset the database.)*

Verify that `public.users` includes `mobile_number`, `status`, `must_change_password`, and `password_reset_requested_at`; `enforce_max_100_users()` is active; `public.songs` includes `language` (`idx_songs_language`); and `public.song_requests`, `public.user_activity_*`, and `public.song_play_stats` tables are created with RLS enabled.

---

## 4. Deploy `manage-users` & Bootstrap Akash's Sole Admin Account

> **Security Warning:** Never place your `SUPABASE_SERVICE_ROLE_KEY` in `.env`, `VITE_*` variables, or frontend source code. The Service Role Key is injected automatically only on Supabase's server-side Edge Functions runtime.

### Option A — One-Click Bootstrap via `manage-users` Edge Function
1. Deploy the updated `manage-users` Edge Function:
   ```bash
   npx supabase login
   npx supabase link --project-ref YOUR_PROJECT_ID
   npx supabase functions deploy manage-users
   ```
2. Call `bootstrap_admin` once to create Akash's Auth account (`deshmukhakash137@gmail.com`) and `public.users` row (`7498538728`, `role: 'admin'`, `status: 'approved'`):
   ```bash
   curl -X POST "https://YOUR_PROJECT_ID.supabase.co/functions/v1/manage-users" \
     -H "apikey: YOUR_SUPABASE_ANON_KEY" \
     -H "Authorization: Bearer YOUR_SUPABASE_ANON_KEY" \
     -H "Content-Type: application/json" \
     -d '{"action":"bootstrap_admin"}'
   ```
   *(Before running `bootstrap_admin`, create Akash in **Authentication → Users** or temporarily set `ADMIN_BOOTSTRAP_PASSWORD` in Edge Function secrets, then clear the secret afterwards.)*

### Option B — Manual Auth + SQL Setup (Recommended for Production)
1. In **Authentication → Users**, click **Add user → Create new user**:
   - **Email:** `deshmukhakash137@gmail.com`
   - **Password:** Choose a strong, private Admin password (do not reuse any default/example password)
   - **Auto Confirm User:** Checked
2. Copy the created user's **UUID** and run in **SQL Editor**:
   ```sql
   INSERT INTO public.users (id, email, mobile_number, display_name, role, status, is_active, must_change_password)
   VALUES (
     'PASTE-AKASH-AUTH-USER-UUID-HERE',
     'deshmukhakash137@gmail.com',
     '7498538728',
     'Akash Deshmukh',
     'admin',
     'approved',
     TRUE,
     FALSE
   )
   ON CONFLICT (id) DO UPDATE
   SET
     mobile_number = '7498538728',
     display_name = 'Akash Deshmukh',
     role = 'admin',
     status = 'approved',
     is_active = TRUE;
   ```

---

## 5. How Registration, Approval & Password Reset Work
1. A new member opens the **Register** tab in SADify, enters **Full Name**, **Email ID**, **10-digit Mobile Number**, **Password**, and **Confirm Password**.
2. SADify creates the Auth user (`signUp`), inserts their `public.users` row with `status = 'pending'`, and signs out immediately.
3. Akash opens **Admin Dashboard → Pending Approval Requests** and clicks **Accept** (approves up to 100 total approved users) or **Reject** (marks `'rejected'` and bans the unapproved auth record).
4. Approved active members sign in with **Email ID or Mobile Number + Password**.
5. If a member forgets their password, they tap **Forgot Password? → Notify Admin for Temporary Password**, ask Akash to click the **Key** icon in **Admin Dashboard**, receive a one-time temporary password privately, and are forced to set a permanent new password right after logging in.
