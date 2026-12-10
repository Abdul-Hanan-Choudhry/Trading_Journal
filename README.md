# Gold Journal (XAUUSD) - multi-account

Every time you press **Save trade**, the journal for the **selected account** is written to its own CSV file in your
Vercel Blob storage. Open the app on any device, enter your password once, pick an account, and your trades are there.

| Account | CSV file in storage |
|---|---|
| Main account | `journal/trading-journal.csv` |
| every other account | `journal/accounts/<account-id>/trading-journal.csv` |

## What is inside

| File | Job |
|---|---|
| `public/index.html` | The journal page you use |
| `public/vendor/xlsx.full.min.js` | Excel export library (included, no CDN needed) |
| `api/journal.js` | Reads and saves one account's CSV |
| `api/accounts.js` | Creates, renames and removes accounts |
| `lib/*.js` | CSV writing/reading, calculations, storage |
| `package.json` | Dependencies (`@vercel/blob`), installed automatically by Vercel |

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

### Step 4. Set your password
1. Project > **Settings** > **Environment Variables**.
2. Add one variable:
   - Name: `JOURNAL_PASSWORD`
   - Value: a long password you can remember (16+ characters, for example three random words and a number)
   - Environments: tick Production, Preview and Development
3. Click **Save**.

### Step 5. Redeploy (needed so the new settings are used)
Project > **Deployments** > click the **...** menu on the latest deployment > **Redeploy** > confirm.

### Step 6. Check that it works
1. Open your Vercel link. A box asks for the password. Type the one from Step 4.
2. The top line should say **Connected. Your first saved trade creates the CSV file.**
3. Fill in one test trade and press **Save trade**. The top line changes to
   **Saved to your CSV at 02:43 PM (1 trade)**.
4. Prove it is in storage: Vercel > Storage > your Blob store > you should see `journal/trading-journal.csv`.
5. Delete the test trade (Delete button in the table). Done.

### Step 7. Add your accounts
1. Top of the page: click **+ New account**, type a name (for example `Prop firm 50k`), press OK.
   The page switches to the new, empty account.
2. Use the **Account** dropdown to move between accounts. Each one has its own trades, charts, settings and CSV.
3. **Rename** changes the name of the selected account. **Remove** hides it from the list; its CSV is NOT erased.
4. If an account needs a different pip size or dollars per pip, open **Settings** at the bottom while that account is selected.

### Step 8. Use it on your phone
Open the same link in your phone browser, enter the password once. In Chrome: menu > **Add to Home screen**.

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
- **Safety:** only someone with your password can read or write. Text starting with `=` is stored safely so Excel will not run it as a formula.

## If something goes wrong
| You see | What to do |
|---|---|
| "The server has no JOURNAL_PASSWORD set" | Do Step 4, then Step 5 (Redeploy) |
| "Blob storage is not connected to this project" | Do Step 3 (connect the store to the project), then Redeploy |
| "That password was not accepted" | Type the exact value of `JOURNAL_PASSWORD`. If you changed it, redeploy |
| "Not saved to the CSV yet ... Retrying" | Internet problem. Your trade is safe in the browser and saves by itself later |
| Page loads but nothing ever saves | Open `/api/journal` in the browser: it should say `Wrong password` (that means the server works) |

## Testing on your computer (optional)
```
npm install
JOURNAL_PASSWORD=test JOURNAL_LOCAL_DIR=./.data npm run local
```
Open http://localhost:3000. CSV files appear in `.data/journal/`. Run `npm test` to run the automatic tests.
