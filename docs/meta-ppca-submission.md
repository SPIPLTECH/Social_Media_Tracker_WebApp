# Meta App Review: Page Public Content Access (PPCA)

Everything to paste into the Meta for Developers forms for app **"Social Media"** (ID 927374803737263),
business portfolio of **Soft Polynomials (India) Private Limited**. Replace `https://YOUR-APP.vercel.app`
with the live dashboard URL before submitting.

---

## 1. App settings → Basic

| Field | Value |
|---|---|
| Display name | Social Media (or "Campaign Dashboard - Vidarbha East") |
| App domains | `YOUR-APP.vercel.app` |
| Contact email | spiplitinfra@softpolynomials.com |
| Privacy Policy URL | `https://YOUR-APP.vercel.app/privacy` |
| Terms of Service URL | `https://YOUR-APP.vercel.app/terms` |
| User data deletion | Data deletion instructions URL: `https://YOUR-APP.vercel.app/data-deletion` |
| Category | Business and pages |
| App icon | 1024 × 1024 PNG |
| Business portfolio | Soft Polynomials (India) Private Limited (must be **Verified**) |

App mode: **Live**.

---

## 2. Request: App Review → Permissions and Features → Page Public Content Access → Request advanced access

### "Tell us how you will use this feature" (paste)

> Soft Polynomials (India) Private Limited runs the dashboard for the Vidarbha AI Awareness Campaign, a public
> awareness campaign carried out by about 500 Authorised Learning Centres (ALCs, computer-training institutes)
> across six districts of Maharashtra, India (Nagpur, Gondia, Gadchiroli, Bhandara, Chandrapur, Wardha).
> Each ALC agreed to publish campaign posts on its own public Facebook Page and gave the campaign the Page link.
>
> We use Page Public Content Access only to read the latest public posts of these known, public Facebook Pages,
> so that campaign coordinators can see, every day, whether each centre has posted. For each post we store only
> the post ID, permalink, publish time, post type and public counts (reactions, comments, shares, video views).
>
> We do not read personal profiles, we do not collect any data about people who follow, react to or comment on
> a Page (no names, profiles or comment text), we do not search Facebook for other Pages, and we do not sell,
> share or advertise with this data. The list of Pages is fixed and supplied by the campaign's district
> coordinators.
>
> Coordinators log in to our dashboard and see, per district, which ALCs posted today, a posting calendar and
> total views. The public dashboard shows only district-level totals, never individual Pages.

### Step-by-step instructions for the reviewer (paste)

> 1. Open https://YOUR-APP.vercel.app/ - the public dashboard shows district totals: total views and how many
>    ALCs posted today.
> 2. Click "Log in" and sign in with the test account provided below.
> 3. The Dashboard lists every ALC in the district. The "Today" column shows FB (Facebook) green when the
>    centre's public Page has a post today; "Facebook" shows the number of posts found.
> 4. Click any ALC name to see its Facebook Page link and the recent public posts read through the Graph API
>    (permalink, time, counts only).
> 5. "Calendar" shows posting per day for the month.

### Test credentials
Create a read-only reviewer login (one district, cannot change other districts) and give it only to Meta:

```
npm run admin:create -- --email meta-reviewer@spiplsitech.com --name "Meta Reviewer" --role DISTRICT_ADMIN --districts Nagpur
```

The command asks for the password; type it into the Meta form only. Delete the account after approval.

---

## 3. Data handling questions (Data Use Checkup)

| Question | Answer |
|---|---|
| Who is responsible for the data? | Soft Polynomials (India) Private Limited |
| Do you share Platform Data with others? | No. Service providers that host/process it for us only: MongoDB Atlas (database), Vercel (hosting). |
| Where is it processed? | India (users) and the cloud regions of MongoDB Atlas and Vercel. |
| Purpose | Showing campaign coordinators whether participating centres posted on their public Pages. |
| Retention | For the campaign; deleted within 90 days after it ends, or within 30 days of a deletion request. |
| Requests from public authorities | We have not received any. Policy: we review the legality of any request, challenge unlawful ones and disclose the minimum required. |
| Security | HTTPS only, hashed passwords, role-based access per district, database access restricted by credentials. |

---

## 4. Screencast script (2-3 minutes, record the screen with voice or captions)

1. **(0:00)** Show the browser address bar with `https://YOUR-APP.vercel.app/`. Caption: *"Campaign dashboard for the
   Vidarbha AI Awareness Campaign."* Point at district totals.
2. **(0:20)** Click **Log in**, sign in with the reviewer account.
3. **(0:35)** Dashboard: caption *"Each row is a training centre that gave us its public Facebook Page link."*
   Hover the **FB** chip of a centre that posted today: *"Green = a public post today, read with Page Public Content Access."*
4. **(1:00)** Click a centre → show its **Facebook profile** card with the Page link, then the list of recent posts
   (time, permalink, counts). Caption: *"Only post ID, link, time and public counts are stored - no user data."*
5. **(1:30)** Open the Page link in a new tab to show it is a **public Facebook Page** (same latest post).
6. **(1:50)** Back in the dashboard open **Calendar**: *"Coordinators see posting per day."*
7. **(2:10)** Show `/privacy` and `/data-deletion` briefly. End.

Keep the video and the written use case saying the same thing. Request **only** Page Public Content Access.

---

## 5. If Meta asks for a test API call
Make one Graph API call for our own Page (e.g. the CourseRanger Page) in the Graph API Explorer with the app selected:
`GET /{page-id}/posts?fields=id,created_time,permalink_url`.
