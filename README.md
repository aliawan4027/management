# Preciseway Engineering — Team Manager

A browser-based team manager built with React and Vite for Preciseway Engineering. It tracks team members, day-by-day attendance, outstanding dues, company bills/expenses, laptop check-in/out, and the wider IT equipment inventory.

## Run locally

1. Install Node.js 18 or newer.
2. Copy `.env.example` to `.env.local` and set the sign-in values.
3. In this folder, run `npm install`.
4. Run `npm run dev` and open the local address Vite prints.

## Deploy to Vercel later

Import the project in Vercel as a Vite app. Use `npm run build` for the build command and `dist` as the output directory. Set `VITE_LOGIN_USERNAME` and `VITE_LOGIN_PASSWORD` in Vercel's project environment variables before building. Before using real records, configure a Vercel Firewall custom rule for your network.

## Records and exports

Records are saved in the current browser's local storage. There is no database or account sync, so records are specific to this browser and device. Member details, due records, expense records, and IT equipment can be edited; attendance can be amended with Present, Absent, Late, or Very late. Equipment records track category, model/details, quantity, available/in-use status, assignee, serial/tag, and notes. Laptop status can also be changed. Removing a member hides them from current attendance and laptop lists while preserving historical records and balances. Dues and other bills/expenses use an amount date, not a due date. Existing saved due dates are carried over into the amount-date field so the current local records remain intact. Amounts default to PKR. Attendance and dues exports are Excel workbooks (`.xlsx`) with detailed records and summaries; bills, expenses, and IT equipment have Excel and PDF exports too. The Settings page can export the full company workbook overall, by month, or by week. Excel exports use bold colored headings, section bands, alternating row colors, readable column widths, filters, and PKR number formatting. The PDF action opens the browser's print dialog; choose **Save as PDF** there.

## Sign-in

The app shows a username/password form and keeps the sign-in for the current browser session. This is a client-side convenience gate: the credentials are included in the static website code and can be inspected or bypassed. Add server-side authentication before deploying sensitive company records to the public internet. The sign-in does not change or erase locally saved records.

## Vercel and network access

Deploying the React app to Vercel makes its pages reachable from the public internet by default. A browser app cannot read the Wi-Fi name (SSID), including `basegride 5ghz`. To allow only that network, use the Vercel project's **Firewall → Custom Rules** and deny requests whose IP address does not equal the router's public IP. Vercel WAF custom rules are available on all plans; Hobby allows up to three rules. Start with a log rule, confirm it matches outside IPs, then change its action to Deny. This protects by public IP, so other devices on that same Wi-Fi can also access the site. If the router's public IP changes, update the rule. The site cannot enforce this restriction until it is deployed and the rule is published in Vercel.
