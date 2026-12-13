# Deploying Remember When

Two free accounts: Supabase (database and photo storage) and GitHub (hosts the page).

## 1. Supabase
1. supabase.com > New project. Any name, set a database password, pick a US region.
2. Authentication > Sign In / Providers > turn on **Allow anonymous sign-ins**, save.
3. SQL Editor > New query.
   - Already ran an older setup.sql? Paste and run `supabase/reset.sql` first (this clears test data).
   - Then paste everything from `supabase/setup.sql` and Run. It should say "Success".
4. Click **Connect** (top of the project page) or Settings > API Keys. Copy the Project URL and the publishable (or anon) key.
5. Paste both into `config.js` using Notepad. Never use the secret / service_role key.

## 2. GitHub
1. github.com > New repository (public), e.g. `remember-when`.
2. "uploading an existing file" > drag in everything from this folder, including `vendor` and `supabase`. Commit.
   Updating later? Upload the changed files again and choose Commit; they replace the old ones.
3. Settings > Pages > Deploy from a branch > `main` / root > Save.
4. In about a minute: https://YOUR-USERNAME.github.io/remember-when/

## 3. Play
Open the link in Safari, Share > Add to Home Screen. Start a game, send the invite link, approve people as they ask to join.

## Updating an existing site to v3 (round time setting, better HEIC)
1. Supabase > SQL Editor > New query: paste all of `supabase/update-v3.sql` and click Run. Your games and photos are kept.
2. GitHub: upload `app.js`, `api.js`, `index.html` and the `vendor` folder (new files: `heic-to.js`, `heic2any.min.js`). Do NOT upload `config.js`.
3. Hard refresh the site (Ctrl+Shift+R, or close and reopen the tab on iPhone).
