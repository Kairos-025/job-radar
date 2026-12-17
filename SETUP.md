# Setup

About 20 minutes, once. Everything here is free.

## 1. Put it on GitHub

1. On GitHub, create a new **public** repository named `job-radar`. Leave it empty.
2. Unzip this folder, open a terminal inside it, and run:

```
git init -b main
git add .
git commit -m "Add job radar"
git remote add origin https://github.com/Kairos-025/job-radar.git
git push -u origin main
```

## 2. Turn it on

1. In the repository, open **Settings > Pages** and set **Source** to **GitHub Actions**.
2. Open **Actions > Job radar > Run workflow**.
3. Wait for the green tick. The app is then at `https://kairos-025.github.io/job-radar/`.

The first run starts by itself when you push and fails, because Pages isn't on yet. That's expected.

## 3. Install the app

- **Phone:** open the link in Chrome, then menu > **Add to Home screen** > **Install**.
- **Computer:** open the link in Chrome or Edge and press **Install app**.
- In the app's settings, add your phone number for resumes. It stays on that device.

## 4. Phone alerts

1. Open the installed app on your phone and go to **Settings > Alerts on this device > Turn on**.
2. Allow notifications, press **Copy code**, then **Open GitHub**.
3. Name the secret `PUSH_ALERTS`, paste the code, and press **Add secret**.
4. To test it, open **Actions > Job radar > Run workflow** with **Send a test alert** ticked.

If the app later shows **Fix alerts**, the old code stopped working. Press it, then paste the new code over the old one.

For a second device, edit the secret and put each code on its own line. The code works like a password, so don't share it.

## 5. Same marks on every device (optional)

In the Firebase console for `kairos-portfolio`, open **Firestore > Rules** and add this next to your existing rules, inside `match /databases/{database}/documents { ... }`:

```
match /radar/marks {
  allow read, write: if request.auth != null
    && request.auth.uid == "UuqB2kdigXPy8Qaok4AK0txO9Sn1";
}
```

Publish, then press **Sign in** in the app's settings.

## 6. More jobs (optional)

The list and company boards are mostly internships and big companies. For part-time, junior and local jobs across Canada, get a free key at `developer.adzuna.com` and add two more secrets: `ADZUNA_ID` and `ADZUNA_KEY`.

## Changing things

| To change | Edit |
|---|---|
| Companies to watch | `finder/companies.json` |
| Job types, hours, fields, skills it knows | the lists at the top of `finder/rules.py` |
| What resumes say, and the different ways they say it | `app/data/bank.json` |
| Course skills used for matching | `app/data/extra.json` |
| How many days back it looks (7) | `FRESH_DAYS` in `finder/main.py` and `MAX_DAYS` in `app/app.js` |
| How often it runs | `cron` in `.github/workflows/radar.yml` |

Run the tests with `python -m unittest tests.test_finder`.
