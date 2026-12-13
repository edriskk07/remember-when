# Deploying Remember When

Two free accounts: Supabase (database and photo storage) and GitHub (hosts the page).

## 1. Supabase
1. supabase.com > Sign in > New project. Pick any name, set a database password (save it), choose a US region.
2. Authentication > Sign In / Providers > turn on **Allow anonymous sign-ins** and save.
3. SQL Editor > New query > paste everything from `supabase/setup.sql` > Run. It should say "Success".
4. Project Settings > API Keys. Copy the **Project URL** and the **anon / publishable key**.
5. Paste both into `config.js`.

## 2. GitHub
1. github.com > New repository. Name it e.g. `remember-when`. Public. Create.
2. "uploading an existing file" > drag in everything from this folder (including `vendor` and `supabase`). Commit.
3. Settings > Pages > Source: Deploy from a branch > `main` / root > Save.
4. After about a minute your game is at https://YOUR-USERNAME.github.io/remember-when/

## 3. Play
Open the link in Safari, tap Share > Add to Home Screen, start a game, send the invite link.
