# Meta App Review: "Connect Facebook Page" (pages_show_list, pages_read_engagement)

Submit on app **"Social Media"** (ID 927374803737263, already Live), business portfolio **Soft Polynomials (India)
Private Limited** (verified, ID 1119226304158250). The site's Connect flow uses this app (Vercel: FB_APP_ID,
FB_APP_SECRET, FB_LOGIN_CONFIG_ID).
Live URL: `https://socialmediatrackerwebapp.vercel.app`

Until pages_show_list and pages_read_engagement have **Advanced access**, Facebook Login works only for people with a
role on the app; everyone else sees "Feature unavailable". (The other app, "Social Media App" 1152074674494249, is in
Development mode and cannot go Live before an approved review; it shows "App not active".)

---

## 0. Before submitting

- App settings → Basic: Privacy Policy `/privacy`, Terms `/terms`, User data deletion → Data deletion instructions URL `/data-deletion`,
  app icon 1024×1024, category Business, contact email spiplitinfra@softpolynomials.com. Save.
- The latest code is deployed (Privacy and Data Deletion pages show how to request deletion).
- Facebook Login for Business → Configurations: the configuration used by the app (FB_LOGIN_CONFIG_ID) asks only for
  **pages_show_list** and **pages_read_engagement**, asset type **Pages**.
- Valid OAuth Redirect URI: `https://socialmediatrackerwebapp.vercel.app/api/facebook/callback`.

---

## 1. App purpose (if the form asks for it)

> Soft Polynomials (India) Private Limited runs the dashboard for the Vidarbha AI Awareness Campaign, a public awareness
> campaign carried out by Authorised Learning Centres (ALCs, computer-training institutes) in six districts of
> Maharashtra, India. Each centre publishes campaign posts on its own public Facebook Page. Campaign coordinators use
> the dashboard to see, each day, whether each centre has posted.
>
> A centre owner opens https://socialmediatrackerwebapp.vercel.app/connect, enters the centre's ALC code and logs in
> with Facebook Login for Business, choosing only the centre's Page. The app then reads that Page's own posts (post
> ID, link, publish time, public like/comment counts) a few times a day. The app never posts, never sends messages and
> never reads personal profiles or data about people who interact with the Page.

---

## 2. pages_show_list → "Tell us how you will use this permission"

> When a centre owner connects their Facebook Page on our /connect page, we use pages_show_list once, right after
> login, to get the Page(s) the person chose in the Facebook Login for Business dialog, so we can link that Page to the
> centre's ALC code and store its Page access token (encrypted). We do not show, store or use any other Page. The
> person can choose exactly one Page in the dialog and can remove the connection at any time in Facebook (Settings >
> Business integrations).

---

## 3. pages_read_engagement → "Tell us how you will use this permission"

> We use pages_read_engagement to read the connected Page's own published posts: post ID, permalink, publish time,
> post type and public counts (reactions, comments). This is the only data we read. It is shown to the campaign's
> district and regional coordinators as "posted today / not posted" per centre, and as district totals on the public
> campaign dashboard. We never publish, edit or delete anything on the Page, never read messages, and never read
> information about the people who like or comment on posts. Data is kept for at most 150 days.

---

## 4. Screencast (one video, about 2 minutes, used for both permissions)

Record the browser (no sound needed; Meta accepts captions/annotations). Show:

1. Open `https://socialmediatrackerwebapp.vercel.app/connect`.
2. Type the ALC code (e.g. `14210000`) and click **Connect Facebook Page**.
3. The Facebook Login for Business dialog opens: log in, show the permissions list (pages_show_list,
   pages_read_engagement), choose **one** Page, click Continue / Save.
4. You are sent back to /connect with the green message "<Page name> is connected for ALC 14210000".
5. Log in to the dashboard (`/login`) as a district coordinator (DCU).
6. Open **Daily Tracking** and show the centre's Facebook column with today's post (link, time, likes) =
   this is where pages_read_engagement data is used.
7. (Optional) Open the post link to show it is the Page's own public post.

Tip: post something on the test Page a few minutes before recording, so step 6 shows a post.

---

## 5. Reviewer instructions ("How can we test it")

> 1. Open https://socialmediatrackerwebapp.vercel.app/connect (no login to our site is needed).
> 2. Enter ALC code 14210000 and click "Connect Facebook Page".
> 3. Log in with a Facebook account that manages a Page and choose that Page.
> 4. You will see a confirmation that the Page is connected. Posts of that Page appear on our coordinators' dashboard
>    within about one hour (the dashboard is for campaign staff; the screencast shows it).

If Meta asks for dashboard login details, create a separate reviewer login (Super admin → new DISTRICT_ADMIN for one
district) and enter it only in Meta's form; do not reuse a real DCU password.

---

## 6. After approval

- Switch the app to **Live**.
- Send centres the /connect link (Dashboard → "Copy Facebook connect link").
