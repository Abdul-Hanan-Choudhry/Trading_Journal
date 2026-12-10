# Gold Journal (XAUUSD) - multi-user, multi-account

A trading journal with sign-in, chart screenshots, a dashboard, a trades page, analytics, and light/dark themes.
Every save is written to a CSV file in your private Vercel Blob storage.

**Pages**
- **Dashboard**: KPIs (net P/L, win rate, profit factor, drawdown) compared with the previous period, equity curve,
  journal coach (strengths and watch-outs worked out from your trades), outcomes, and recent trades.
- **Trades**: only the table, with search and filters (dates, side, result, mistake, has screenshot), sorting and pages.
  Click a row to see the full trade with its screenshot.
- **Analytics**: daily P/L calendar, P/L by month, weekday, session, mistake and result, buy vs sell, and day/month tables.
- **Settings**: profile, password, trading accounts, pip settings, theme, import/export.
- **Log a trade** (button on every page, or press `N`): attach a chart screenshot by dropping a file, choosing one,
  or pasting with Ctrl+V. Screenshots are compressed in the browser and stored privately next to the account's CSV.

**Users.** Everyone signs in with email + password. Each user's trades, accounts and screenshots are private to them.
The **first user** to sign up is the owner and keeps every trade saved before logins were added.

| What | File in storage |
|---|---|
| Users (password hashes only) | `auth/users.json` |
| Owner, Main account | `journal/trading-journal.csv` |
| Owner, other accounts | `journal/accounts/<account-id>/trading-journal.csv` |
| Other users | `users/<user-id>/...` (same layout) |
| Screenshots | `<account folder>/shots/<file>` |

## What is inside

| File | Job |
|---|---|
| `public/index.html`, `public/assets/app.js` | The journal app (dashboard, trades, analytics, settings) |
| `public/login.html`, `public/assets/login.js` | Sign in / create account |
| `public/assets/app.css`, `public/assets/charts.js` | Design (light + dark) and the charts |
| `public/vendor/xlsx.full.min.js` | Excel export library (included, no CDN needed) |
| `api/auth.js` | Sign up, sign in, sign out, profile, password |
| `api/journal.js` | Reads and saves one account's CSV |
| `api/accounts.js` | Creates, renames and removes accounts |
| `api/media.js` | Uploads, serves and deletes trade screenshots |
| `lib/*.js` | Sessions, CSV writing/reading, calculations, storage |

## Upgrading an existing deployment
Nothing to move. Push the new code; Vercel redeploys. Then open the site: it shows **Set up your journal**.
Create your account and type your current `JOURNAL_PASSWORD` as the invite code. You become the owner and see all your trades.
Recommended afterwards: add `AUTH_SECRET` (long random text) and `SIGNUP_CODE` (the code you give to other users), then redeploy.
Set `OPEN_SIGNUP=true` only if you want anyone to be able to register.

---

## DEPLOY ON VERCEL - complete steps

You need: a free GitHub account and a free Vercel account (sign up at vercel.com with "Continue with GitHub").

### Step 1. Unzip and put the folder on GitHub
1. Unzip `gold-journal.zip`. You get a folder called `gold-journal`.
2. On github.com click **+** (top right) > **New repository**. Name it `gold-journal`.
   Choose **Private**. Do not tick "Add a README". Click **Create repository**.
3. Open a terminal inside the `gold-journal` folder and run these lines one by one
   (replace `YOUR-USERNAME` with your GitHub username):
   ```
   git init
   git add .
   git commit -m "Gold journal"
   git branch -M main
   git remote add origin https://github.com/YOUR-USERNAME/gold-journal.git
   git push -u origin main
   ```
   Refresh the GitHub page. You should see your files (`api`, `lib`, `public`, `package.json` ...).
   The file `.gitignore` already stops secrets from being uploaded.

### Step 2. Create the project on Vercel
1. Go to vercel.com/new. Find `gold-journal` in the list and click **Import**
   (if it is missing, click "Adjust GitHub App Permissions" and allow that repository).
2. Leave every setting as it is. (Framework: **Other**. No build command. Output folder is already set by `vercel.json`.)
3. Click **Deploy**. It finishes in about a minute and gives you a link like `https://gold-journal-xxxx.vercel.app`.
   The page will open but saving will not work yet. Steps 3 and 4 fix that.

### Step 3. Create the storage for your CSV files
1. In your Vercel project, open the **Storage** tab.
2. Click **Create** (or **Create Database**) and choose **Blob**.
3. Give it a name, for example `journal-files`.
4. **Important:** set access to **Private** (so nobody can open your files by link).
5. Click **Create**, then make sure it is **connected to the `gold-journal` project** for all environments
   (Production, Preview, Development). Vercel then adds the setting `BLOB_READ_WRITE_TOKEN` for you.
   You can check under Project > **Settings** > **Environment Variables**.

### Step 4. Set your secrets
1. Project > **Settings** > **Environment Variables**.
2. Add two variables (tick Production, Preview and Development for both):
   - `AUTH_SECRET`: long random text (40+ characters). It signs login sessions.
   - `SIGNUP_CODE`: an invite code. Anyone creating an account must type it.
3. Click **Save**.

### Step 5. Redeploy (needed so the new settings are used)
Project > **Deployments** > click the **...** menu on the latest deployment > **Redeploy** > confirm.

### Step 6. Check that it works
1. Open your Vercel link. It shows **Set up your journal**. Type your name, email, a password, and the `SIGNUP_CODE`.
2. The sidebar shows **Connected · log your first trade**.
3. Press **New trade**, fill in a test trade, paste a screenshot (Ctrl+V), press **Save trade**.
   The sidebar changes to **Saved 02:43 PM · 1 trade**.
4. Prove it is in storage: Vercel > Storage > your Blob store > you should see `journal/trading-journal.csv` and `journal/shots/`.
5. Delete the test trade (Trades page > trash icon). Done.

### Step 7. Add your accounts
1. **Settings** > Trading accounts > **New account**, type a name (for example `Prop firm 50k`).
   The page switches to the new, empty account.
2. Use the account dropdown at the top to move between accounts. Each one has its own trades, screenshots, settings and CSV.
3. The pencil renames an account. The trash icon hides it from the list; its CSV is NOT erased.
4. If an account needs a different pip size or dollars per pip, change **Instrument** in Settings while that account is open.

### Step 8. Use it on your phone
Open the same link in your phone browser and sign in. In Chrome: menu > **Add to Home screen**.

---

## Updating the app later
Change files, then `git add . && git commit -m "update" && git push`. Vercel redeploys by itself. Your CSV files are
in Blob storage, so they are never touched by a redeploy.

## Where are my CSV files?
- In the app: **Export CSV** downloads the CSV of the account you are looking at.
- In Vercel: Storage > your Blob store.
- Safety copies are in each account's `backups/` folder: one for the first save of each day, and one before any save that removes a trade.

## Handled for you
- **Offline or bad network:** the trade is kept in your browser and sent when the connection is back.
- **Two devices:** if both changed the same account, the changes are combined, nothing is overwritten.
- **Importing your old Excel:** **Import** reads your `Trading_Journal.xlsx` layout (the "Ex." row is skipped) into the account you have selected. Duplicates are ignored.
- **Safety:** passwords are stored as scrypt hashes; sessions are HttpOnly cookies; each user can only reach their own files;
  uploads are checked to be real PNG/JPG/WebP images. Text starting with `=` is stored safely so Excel will not run it as a formula.
- **Signing out** removes your copy of the journal from that browser.

## If something goes wrong
| You see | What to do |
|---|---|
| "The server has no AUTH_SECRET set" | Do Step 4, then Step 5 (Redeploy) |
| "That invite code is not correct" | Type the exact `SIGNUP_CODE` (or `JOURNAL_PASSWORD` if you never set one) |
| "Sign-up is closed on this journal" | Set `SIGNUP_CODE` (or `OPEN_SIGNUP=true`), then Redeploy |
| Forgot your password | No email reset yet. The owner can delete your entry in `auth/users.json` (Blob store) so you can sign up again; your trades stay |
| "Blob storage is not connected to this project" | Do Step 3 (connect the store to the project), then Redeploy |
| "Not saved to the CSV yet ... Retrying" | Internet problem. Your trade is safe in the browser and saves by itself later |
| Page loads but nothing ever saves | Open `/api/auth?info=1` in the browser: it should show `{"firstUser":...}` (that means the server works) |

## Testing on your computer (optional)
```
npm install
npm run local
```
Open http://localhost:3000 and create an account (locally sign-up is open unless you set `SIGNUP_CODE`).
Files appear in `.data/`. Run `npm test` to run the automatic tests.
