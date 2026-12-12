# BaseGrid — Team Manager

A React and Vite workspace for members, weekly locked attendance, office cash, departure and break times, dues, expenses, IT equipment, laptop check-in/out, and team demand requests. Records sync across signed-in browsers through Cloud Firestore.

## Run locally

1. Install Node.js 18 or newer.
2. Copy `.env.example` to `.env.local` if you need to change the displayed username.
3. Run `npm install` and then `npm run dev`.

## Firebase setup

The Firebase web config in `src/firebase.js` is public client configuration. Firestore Security Rules and Firebase Authentication protect the records.

1. In Firebase Console, open project `management-cc447` and create a Cloud Firestore database.
2. In **Authentication → Sign-in method**, enable **Email/Password**.
3. In **Authentication → Users**, create the shared account with email `basegride@management-cc447.firebaseapp.com`. Set the password that staff will enter on the sign-in screen. The visible app username remains `BaseGride`.
4. Publish the rules from `firestore.rules` to **Firestore → Rules**. They allow the shared account to access only the BaseGrid workspace collections, keep cash entries append-only, and lock previous-week attendance. Do not replace them with public read/write rules.
5. In **Authentication → Settings → Authorized domains**, add the deployed Vercel hostname (currently `management-seven-orpin.vercel.app`). Add `localhost` if you will use local development.
6. Remove the old `VITE_LOGIN_PASSWORD` variable from Vercel. Firebase Authentication now verifies the password; it must not be compiled into the frontend.

On the first successful login in a browser, existing local records are merged into Firestore. Remote records with the same record ID are kept. Subsequent changes sync to other signed-in browsers in real time. The app also caches a copy in each browser for quick loading; watch the header sync indicator and keep using **Settings → Download all website data** for backups.

This project currently uses one shared Firebase account because the sign-in is `BaseGride`. Anyone with that account's password can access the company workspace. For individual employee access, add separate Firebase accounts and update the authentication/rules design before sharing the site broadly.

## Demand requests

The **Demands** page stores the requester, requested item, quantity, details, request date, approval decision, and whether it has been given. The records are included in the overall, monthly, and weekly workbook exports.

The **Office cash** page tracks the opening balance and each cash addition or deduction with its reason. **Off time & breaks** records each person's departure time and one or more break periods. Attendance exports include per-person totals and very-late arrival times.

## Vercel deployment

The GitHub `main` branch is connected to Vercel, so pushing a commit starts a new production deployment. Set `VITE_LOGIN_USERNAME=BaseGride` only if you want to override the built-in username; there is no frontend password environment variable anymore.

The site itself does not restrict access to a Wi-Fi name/SSID. Restricting it to the BaseGride network requires an IP-based rule at the hosting/network layer, plus the router's current public IP and a Vercel plan/feature that supports the needed production firewall rule. That restriction is separate from Firebase Authentication and is not configured by this app.

## Reports

Attendance, dues, bills/expenses, IT equipment, and demands have Excel exports; report pages can be saved as PDF through the browser print dialog. Settings can download the full company workbook overall, by month, or by week. Excel sheets have bold colored headings, section bands, alternating row colors, readable widths, filters, and PKR number formatting.
