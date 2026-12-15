# Deploying Ingin Budget to Vercel

This sets up one shared ledger that you and Celine can both open on your phones.
You need a GitHub account with this repository pushed, and a free Vercel account.

How it works: the app is a static site plus one serverless function (`api/ledger.ts`)
that stores the ledger in Upstash Redis. Everyone who knows the passcode shares the same data.

**Function format:** `api/ledger.ts` uses Vercel's Web-standard handler format for Node.js
functions (`export default { fetch(request) { ... } }`, using the standard `Request` and `Response`).
Relative imports inside `api/` and `server/` use `.js` extensions so they work as ES modules.

## 1. Import the project into Vercel
1. Go to https://vercel.com/new and sign in.
2. Choose "Import" next to this repository.
3. Vercel detects Vite automatically. Leave the build settings alone, but do not press Deploy yet.

## 2. Create the Redis database (Upstash via Vercel Marketplace)
1. Open your new project in Vercel, then the **Storage** tab (or Marketplace).
2. Choose **Upstash** and then **Redis**, and create a database (the free plan is plenty).
3. Connect it to this project, for all environments.
4. Vercel adds the environment variables for you (`UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`,
   or the older names `KV_REST_API_URL` and `KV_REST_API_TOKEN`). The app accepts either pair.
5. If you connected the database after the project was already deployed, you must redeploy
   (Deployments > the latest one > Redeploy). New environment variables only apply to new deployments.

### Optional: cloud backups (a second database)
Every change is also copied as a snapshot to a second Upstash database, which keeps the last 100. The Backups tab
in the app lists them and can restore any one. The app works without this; you just won't have backups.
1. In the project's **Storage** tab choose **Upstash**, then **Create**, and make a second Redis database.
2. Connect it to this project, for all environments, and set the environment variable **prefix** to `BACKUP`.
3. Vercel then adds `BACKUP_KV_REST_API_URL` and `BACKUP_KV_REST_API_TOKEN` (the app also accepts
   `BACKUP_UPSTASH_REDIS_REST_URL` and `BACKUP_UPSTASH_REDIS_REST_TOKEN`).
4. Redeploy. Until both values are set the Backups tab says backups aren't set up.

## 3. Set the passcode
1. In the project go to **Settings > Environment Variables**.
2. Add `APP_PASSCODE`. It must be 12 to 100 characters, using only normal keyboard characters
   (letters, digits, symbols and spaces; no accents or emoji). A long phrase such as
   `three random words and a number 42` is better than a short complicated password.
3. Tick Production (and Preview if you want to try it there).
4. Share the passcode with Celine privately. Anyone with the passcode has full access.

## 4. Deploy
Go to **Deployments** and deploy (or push a commit). Wait until it says Ready, then open the URL.

## 5. First-run check
1. Open the site on your phone. You should see the passcode screen.
2. Type a wrong passcode: you should see "Wrong passcode." (a passcode that is too short is rejected straight away).
3. Enter the right passcode. The dashboard shows Elgine and Celine with zero balances.
4. Add a trial expense, then open the site on the other phone, enter the passcode, and check the expense is there.
   Delete the trial expense in History afterwards.
5. If you see "Something went wrong on the server", check the Vercel project's **Logs** and make sure
   `APP_PASSCODE` and the Redis variables are set, then redeploy (variables only apply to new deployments).
6. If the app shows "Something went wrong on the server. Try again." on every load, the most likely cause is
   `APP_PASSCODE`: it is missing, shorter than 12 characters, longer than 100, or contains non-ASCII characters
   (accents or emoji). Fix it in **Settings > Environment Variables** and redeploy.

## Checking Redis for real
The automated tests (`npm test`) use an in-memory stand-in for Redis. After setup you can run the store checks
once against your real database:

```
RUN_REDIS_TESTS=1 UPSTASH_REDIS_REST_URL=<your url> UPSTASH_REDIS_REST_TOKEN=<your token> npm test
```

Copy the URL and token from the Upstash database page (or the Vercel project's environment variables) and do not
commit them. The older names `KV_REST_API_URL` and `KV_REST_API_TOKEN` also work. The check uses a random test key
and cleans up after itself, so your real ledger is not touched.

## Changing (rotating) the passcode
1. In **Settings > Environment Variables**, edit `APP_PASSCODE` to the new value.
2. Redeploy (Deployments > the latest one > Redeploy).
3. Each phone shows "Wrong passcode." on its next load. Enter the new passcode.

The ledger data is not affected.

## Local development
- `npm run dev` runs the app in local mode (data stays in the browser, no server needed).
- `VITE_USE_API=1 npm run dev` talks to `/api/ledger`; run it under `vercel dev` with a `.env.local` copied from `.env.example`.
