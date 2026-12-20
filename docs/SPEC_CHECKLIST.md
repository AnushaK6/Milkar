# Milkar: spec checklist

Status of every feature in `spec.md`, checked against the code on 2026-12-20 (round 9: re-checked line by line; the reminder workflow, photo review, delete event, AI chat/summaries, email setting, required proof and data expiry were fixed).

Legend: ✅ done · 🟡 partly done or working around an account limit · ⬜ not started

Account limits behind most 🟡 items: the AWS project is on the **Free plan**. Translate, Transcribe, Comprehend and Textract are blocked by policy (SCP), and Bedrock is blocked until account verification finishes. Each of these AWS paths is still in the code, with a free fallback underneath it (see `docs/deploy.md`, "Running on the AWS Free plan").

---

## 1. Accounts and roles

| | Item | Notes |
|---|---|---|
| ✅ | Email + password sign-up/login (Cognito) | `AuthScreen`, Amplify Auth |
| ✅ | Google sign-in | Live (round 7). Wired end to end: Google IdP from `googleClientId` in `cdk.json` + secret `milkar/google-oauth` in Secrets Manager; pre-sign-up trigger links a Google login to an existing account with the same verified email; profile auto-created; the frontend retries once after the first account-linking sign-in. |
| ✅ | Account-wide updates | `/inbox`: every notification across events, grouped by event, with a "Needs you" filter; Home shows the top items |
| ✅ | Profile: name, phone, preferred language | `ProfileScreen`, `PUT /profile`. Round 8: phone is truly optional at sign-up (the empty attribute is no longer sent to Cognito) |
| ✅ | Phone visible to admins + people on the same task | `GET /events/{id}/members` shares it with organisers always; with people on a task together (poster ↔ helpers) unless set to organisers only; with everyone if chosen. Round 6: Call / WhatsApp / Email buttons for poster and helpers on the task screen |
| ✅ | Sign-up says who can see the phone | Visibility picker on sign-up and profile |
| ✅ | Invite while creating an event | Step 2 of Create event is the full invite panel: email invites, WhatsApp, share sheet, link and code |
| ✅ | Email invites need consent | **Round 5:** people who already have an account get an *invite* (in-app + email), shown under "Invitations" on Home; they join only if they accept. Press Enter to send; Undo withdraws it. The "no Milkar account" prompt only appears for addresses with no account |
| ✅ | Email address checks | **Round 5:** SES email validation (`GetEmailAddressInsights`) rejects bad syntax and domains that take no mail, and warns on throwaway inboxes. Falls back to a DNS MX lookup, then a format check |
| ✅ | Join by invite link or code → admin approves | `/join/:code`. The pending code survives sign-up. Admins notified |
| ✅ | Outsiders can't see inside an event | **Round 5:** only `approved` members get tasks, people, money, announcements, media or the invite code (server 403). Pending/invited users see a public card (name, dates, place, description) with Accept/Decline or "waiting for approval" |
| ✅ | Approval opens the event by itself | **Round 8:** the waiting screen checks every 5 s and the home list every 6 s while a request is pending. On approval they get a "You're in!" toast, and the event opens without a reload |
| ✅ | Join requests handled inline | **Round 5:** "Asking to join" with Approve / Decline sits above the member list. Open invites are listed below it with Withdraw |
| ✅ | Removal / leaving keeps history | **Round 5:** member rows become `removed` / `left` instead of being deleted, so tasks, comments and expenses keep their name. Open claims are released (poster told). Admins are notified; the removed person is too. Rejoining goes back through approval |
| ✅ | Removal rules | **Round 5:** nobody can remove the creator; only the creator removes or demotes admins; admins remove members; anyone can leave |
| ✅ | Ownership transfer | **Round 8:** the owner can pick "Make owner" on any member (they stay on as admin), and can leave after choosing a successor (default: longest-serving admin, else member). Deleting an account passes running events to that default successor. Only a solo, still-running event blocks deletion. New owner and admins are notified |
| ✅ | Roles per event in DynamoDB (Members table), not Cognito groups | |
| ✅ | Someone can be in many events at once | Home lists every event |
| ✅ | Creator/Admin/Member permissions table | Enforced server-side in events/tasks/notifications Lambdas |
| ✅ | Promote admins (creator + admin), demote (creator only) | `PeopleScreen` menu |
| ✅ | Pin announcements, end event | End event is **creator only** (round-1 decision); pin is admin |
| ✅ | Delete event (creator only) | **Round 9:** an extra *Delete event* button under *End event* on the event board (creator only, confirmed by typing the event's name; still offered after the event has ended). Every other event action is unchanged; *End event* is still the way to finish an event and keep its record. Deletes the event's tasks and comments, money records, announcements and notifications, member rows and its files in S3. The other members get a notice (in-app + email) |
| ✅ | Delete my account | `ProfileScreen` → `DELETE /profile` |
| ✅ | Notifications marked read once seen | **Round 8:** a notification counts as read after 1.2 s on screen (IntersectionObserver), sent in batches to `POST /notifications/read`. Decisions (invites, join requests, reviews, money approvals) stay unread until acted on |
| ✅ | Email on/off | **Round 9:** Profile → *Email* switch (`PUT /notifications/preferences`). The server already honoured it; there was no switch |
| ⬜ | OTP / phone sign-in (stretch) | |

## 2. Tasks

| | Item | Notes |
|---|---|---|
| ✅ | Create by text | `TaskCreationModal` |
| 🟡 | Create by voice in any language | Live mic uses browser speech-to-text (Web Speech API). The AWS Transcribe path is kept for when the SCP is lifted. Hindi, Hinglish and English parse well; other languages rely on the browser |
| 🟡 | Parser fills fields, poster confirms (any language) | Bedrock Nova first (blocked for now), then a rule-based parser: number words in Hindi/English/Devanagari, kal/parso/shaam/baje, places, people vs. item counts, priority and proof hints, the user's own timezone. A confirm screen always comes before posting. **Other languages** (Tamil, Telugu, Bengali, French…): translated to English only to read the structure, then the title is put back into the speaker's language and the description keeps their words. A "Speaking in" picker sets the speech language. If no day is said and the event hasn't started yet, the deadline goes on the event's first day |
| ✅ | Fields: title, priority, deadline, location, headcount (S/M/L or exact), proof type | |
| ✅ | Show posting time | Task detail: "Posted by X · 2 hours ago" |
| ✅ | "Needs people" at top, sorted by priority then deadline, late highlighted | Board column 1. Default "smart" sort puts late tasks first |
| ✅ | Claimed / Done / Mine | **Round 3:** one board. Needs people, In progress and Done sit side by side, with an *Everything / I'm on / I posted* switch and a "For you" strip, so Mine is no longer hidden in a tab |
| ✅ | Approved pushed to bottom with tag | Done column, faded "Approved ✓" |
| ✅ | Edit task details, with notifications depending on state | Poster + claimers notified; deadline and headcount changes called out |
| ✅ | Cancel task (poster/admin) | **Round 3:** UI button added (the backend already had it). **Round 9:** a cancelled task can no longer be claimed, released or marked done (claiming one used to bring it back) |
| ✅ | Comments thread (updates/suggestions) | Text + photo/voice/file, edit/delete, translated per viewer |
| 🟡 | Audio-to-text | Browser speech everywhere you can record. Transcribe is kept as a fallback path |
| ✅ | Filters | Search, status, priority, timing (late, due today, next 24 h, no deadline), people (mine, posted, unclaimed, spots open), proof, follow-ups, and 4 sorts |
| ✅ | Natural-language actions instead of claim/unclaim | "Take this task", "I can't do this", "Need more people" |

## 3. Working on a task

| | Item | Notes |
|---|---|---|
| ✅ | One-tap claim; shared up to headcount; "2 of 4 filled" always visible | Card shows a fill bar and avatars |
| ✅ | DynamoDB claim lock: last spot goes to exactly one person, the other sees "just taken" | Conditional write → 409 "No spots left — just taken". **Round 9:** the write also requires the task to still be live, and "I can't do this" (and a member leaving) is now atomic too: it removes exactly that person and decrements from the count it read, retrying if someone claimed in between (it used to overwrite the whole list) |
| ✅ | Release ("I can't do this") reopens the spot immediately | |
| ✅ | Request more help (how many + why) → back to Needs people, "help requested", poster notified | |
| ✅ | Mark done with note / voice / photo / file / nothing | **Round 9:** the proof type the poster chose is enforced, in the app and on the server: a photo task needs a photo, a voice task a voice note, a note task a note |
| ✅ | Call / contact people on the task | Call button in task detail. **Round 3:** tapping any name opens a profile card with Call, WhatsApp, Email, their tasks and kudos |

## 4. Review

| | Item | Notes |
|---|---|---|
| ✅ | Poster notified when done | |
| ✅ | Looks good + kudos note | Confetti 🎉 |
| ✅ | Needs fixing → linked follow-up task (editable before posting), open to anyone | |

## 5. Communication

| | Item | Notes |
|---|---|---|
| ✅ | Announcements from any member; admins pin/delete | With attachments, translated per viewer |
| ✅ | In-app notifications | Bell drawer + Updates tab; tapping opens the task or summary. You are never notified about your own actions |
| ✅ | Email notifications | **Round 9:** besides invites and thank-you notes, these are emailed (in the person's language, original below, with a link into the app): join requests and approvals, reviews to do, needs-fixing, money requests and decisions, deadline reminders, overdue tasks, money still to settle, ownership changes, deleted events. Off switch in Profile. SES sandbox: recipients must be verified |
| ✅ | Reminders as deadlines approach | **Round 9 fix.** The old workflow ended an hour before the deadline, so overdue escalation almost never ran, and the 6-hour alert had no branch at all. Now `milkar-task-lifecycle` is a loop: check → act or wait until the next milestone → check. Milestones: **−6 h** "needs someone" to every member (only if nobody is on it), **−2 h** reminder (people on it + poster, or everyone if still open), **deadline** task flagged *escalated* + poster and people on it told, **+1 h** organisers told. Runs up to a year (was 7 days, so far-off deadlines got nothing). Editing a deadline restarts it (the old run stops itself); follow-up tasks get one too. Logic in `backend/layers/shared/nodejs/lifecycle.js`, tested in `backend/tests/` |
| ✅ | Thank-you note per member from the real record | Template note now; Bedrock-written note once verified. Translated into each member's language |
| ⬜ | SMS (optional in spec) | Spec says skip unless tested |

## 6. Language

| | Item | Notes |
|---|---|---|
| ✅ | Content shown in each member's language, original below | Tasks, comments, announcements, notifications are translated on read and cached |
| ✅ | **Whole UI translated** (menus, buttons, labels) | **Round 3:** `AutoTranslate` translates every on-screen English string through `/translate/batch` (cached in DynamoDB + the browser). Hindi uses hand-written strings. Names and original text are never translated |
| 🟡 | Translated once per language and cached | DynamoDB cache keyed by sha256. Engine chain: **Amazon Translate → Bedrock → MyMemory (free) → original**. Translate/Bedrock are blocked right now, so MyMemory carries the load, with daily limits |
| ✅ | Deadlines and headcounts never translated (structured fields) | |
| 🟡 | Voice notes transcribed then translated | Transcript comes from browser speech on record (Transcribe is blocked); it is translated per viewer, shown with the original, and can be played back in the viewer's language |
| ✅ | Spoken playback ("Listen") | Polly reads tasks, comments, announcements, proof notes, translated voice-note transcripts and the thank-you note. **Voice matches the speaker**: pitch is measured in the browser when a voice note is recorded (male/female), remembered per user, and used to pick Arjun (male) or Kajal (female) for Hindi/Indian English, and male/female voices for French, German, Spanish and Arabic. Chinese has only a female voice. Tamil, Telugu, Bengali and other languages Polly can't speak use the phone's voice, gender-matched where possible. Audio is cached in S3 by text+voice. **Round 8 fix:** the audio element is now started inside the tap (a silent clip), because browsers, iOS Safari especially, blocked the Polly file that arrived after the network wait. The thank-you note's audio is fetched in advance, and others are fetched on hover. If Polly can't speak the language and the phone has no voice for it, Polly reads the English original. An error shows if nothing can play |
| 🟡 | More languages (stretch) | 14 languages selectable; quality depends on the fallback engine |
| 🟡 | "Use an i18n library" | Custom key table + DOM auto-translator instead of i18next. Same result, no extra dependency |

## 7. Reliability and privacy

| | Item | Notes |
|---|---|---|
| ✅ | Approaching-deadline reminders | 6 h before, to all members, if nobody has taken it (this alert never fired before round 9) |
| ✅ | Quiet tasks: remind claimer → poster → admins → flag late (escalated) | **Round 9:** staged as the spec says: reminder at −2 h, at the deadline the task is flagged late and the poster (and the people on it) are told, an hour later the organisers. Reminders are by deadline, not by "no progress" |
| ✅ | Rekognition face detection: flagged photos visible only to poster/admins | **Round 9:** every picture is checked (proof, comments, announcements, receipts), not just proof photos, and the rule is enforced on the server where read links are signed (it used to be hidden only in the app, and any member could still open the file). The result is kept in the file's S3 tags. Visible to the uploader, the task's poster and organisers. `POST /media/process` now checks the caller is in the event and the file belongs to that task |
| ✅ | "Until they confirm it can be shown" | **Round 9:** *OK to show* under a flagged picture, for the task's poster and organisers (`POST /media/clear`). Others see "hidden until the poster or an organiser OKs it" |
| ✅ | Edits inform affected people | |
| ✅ | Event data expires automatically after the event | Tasks, announcements and notifications get a DynamoDB `ttl` (event end + 180 days). **Round 9:** the event itself, member rows and money records expire too (TTL turned on for `milkar-events`, `milkar-members`, `milkar-expenses`); changing the event's dates or ending it moves every record's expiry with it. Records written before round 9 are re-stamped the next time the event is edited or ended. S3 `events/` objects (photos, receipts, voice, read-aloud audio) expire after 180 days |
| ✅ | Profiles stay until deleted | |
| ✅ | Input checks | **Round 5:** the same rules run in the browser (instant message) and in the Lambdas: names/titles, lengths, end date ≥ start, deadline not in the past, people 1–50, amounts > 0 and ≤ ₹10 lakh, phone 7–15 digits (sent to Cognito as E.164), allowed upload types, 15 MB max |
| ✅ | Unsafe image check | **Round 5:** Rekognition `DetectModerationLabels` checks every uploaded picture; explicit/violent/hate images are deleted and the user is told. If Rekognition is unavailable, the upload goes through |
| ✅ | Ended events are read-only | **Round 3:** server returns 403 for any change to tasks, comments, reviews, announcements and members once ended. UI hides those controls. Money can still be settled |

## 8. Expenses

| | Item | Notes |
|---|---|---|
| ✅ | Need money: amount + reason → poster and admins | |
| ✅ | Approve / approve a different amount / decline with reason | |
| ✅ | Log spend with receipt photo, note or nothing | Can be re-logged until settled |
| ✅ | Flag if spend > approved | |
| ✅ | Each task shows asked, approved, spent and owed | **Round 3:** advance column removed from the UI |
| 🟡 | "Who is holding advance cash" | Advances removed from the UI on request. The backend still accepts them, and older records are netted at settle time |
| ✅ | Settle manually ("paid by UPI") with method + reference | |
| ✅ | Reminders for unsettled amounts after the event | Sent on end event, **and (round 9) again after 3, 7 and 14 days** while anything is still unsettled (wrap-up workflow loop). Also emailed |
| ✅ | Full detail to poster/admins, totals to others | |
| ✅ | Edits logged (audit trail) | |
| ✅ | Duplicate receipt flag | S3 ETag match |
| ✅ | Event budget: asked for and checked | **Round 9:** before this, the budget could only be set from a link on the Money tab, and the only check was an "Over budget" label there (approved vs budget). Now: an optional budget is asked for when **creating** the event and can be changed in **Edit event** (and still on the Money tab). Money requests are checked against it: the approvers' notification says how much is left, the requester is told if it's more than what's left, and the approver sees *"Approving ₹X goes ₹Y over the event budget"* before approving (also when approving a different amount). Going over is allowed but flagged: the expense gets an *Over event budget* flag, organisers are told (in-app + email, `BUDGET_EXCEEDED`), and logged spending that takes the event's total spending over the budget is flagged too. The Money tab shows approved **and spent** against the budget, with how much is left |
| 🟡 | Receipt reading with Textract (stretch) | AnalyzeExpense is in the code, but the SCP blocks it; it switches itself off when denied |

## 9. AI suggestions

| | Item | Notes |
|---|---|---|
| 🟡 | Help fill task details | Done through the parser above. Bedrock is used once verified (project Region first, then us-east-1) |
| ✅ | Chatbot about what's happening in the event | **Round 9:** *Ask Milkar* on the event board (sparkle button). Answers from the live board without Bedrock: what needs people, what's late, what's due in 24 h, what you're on/posted, what's waiting for review, latest announcements, event date/place. Questions in other languages are translated to match. Bedrock answers instead once it's unblocked |
| ✅ | Task summarisation into crisp points | **Round 9:** *Summarise* under long task descriptions (over 140 characters), in the viewer's language. Works without Bedrock (splits sentences and long clauses); Bedrock writes them once unblocked |

## 10. Screens (spec "What the app looks like")

| | Item | Notes |
|---|---|---|
| ✅ | Mobile-first + bottom nav with five tabs | **Round 3:** Home · Board · Updates · People · Money, with an unread badge |
| ✅ | Home / event board, task detail, updates, people, money | Redesign: neutral violet/coral brand, Plus Jakarta Sans + Noto for Indian scripts, bottom-sheet dialogs, floating nav, skeleton loaders. **Each event has an occasion theme** (Celebration, Birthday, Wedding, New Year, Christmas, Festival, Get-together, Community drive, Sports day) that colours its screens |
| ✅ | Sign-in, profile, language selector, task creation with confirm step | |
| ✅ | Event settings for creator/admins | `EventEditModal` (occasion, name, dates, place, description; **round 9:** budget, which wasn't actually in it before) |
| ✅ | Summary screen at the end | Personal note, stats, leaderboard, money |
| ✅ | Installable PWA | vite-plugin-pwa |

## 11. AWS stack

| | Item | Notes |
|---|---|---|
| ✅ | Amplify Hosting | **Not connected to GitHub**: deployed by zip upload. Connecting the repo would give auto-deploys |
| ✅ | Cognito, API Gateway (JWT authoriser) + Lambda, DynamoDB tables | Extra table: Expenses. `milkar-claims` is created but unused: a claim lives on the task item, so the lock is one conditional write |
| ✅ | Step Functions lifecycle + scheduler | Rebuilt in round 9 (see Communication → Reminders) |
| ✅ | Step Functions event wrap-up | `milkar-event-wrapup` (round 8): ending an event lists the members, writes each thank-you note in a Map state (5 at a time, retried per member, one failure doesn't stop the rest), then sends money reminders, repeated after 3, 7 and 14 days while money is unsettled (round 9; the workflow now runs up to 30 days). The events Lambda does the same work inline if the workflow can't start |
| ✅ | Fast reads with background translation | Reads give translation a 2.5 s budget; strings still untranslated are passed to `milkar-translations` by an asynchronous Lambda invoke, which fills the DynamoDB cache. The response carries `X-Translations-Pending` and the app refetches a few seconds later. Lambdas run at 1 GB, which speeds up cold starts |
| ✅ | DynamoDB indexes instead of scans | `userId-createdAt-index` (notifications) and `eventId-createdAt-index` (announcements) on `milkar-updates`. Both fall back to a full, paginated scan if the index is missing |
| 🟡 | EventBridge Scheduler for timers | **Not used** (checked in round 9): Step Functions Wait states time every milestone, up to a year ahead, so no per-task schedules are needed. `@aws-sdk/client-scheduler` is still listed in the layer but unused |
| 🟡 | SNS / SES notifications | The SNS topic and `sendSNS` exist but aren't used (kept for optional SMS). SES works, but the account is still in the **SES sandbox** (only verified recipients, 200/day), and mail is sent from a verified `@gmail.com` address with no DKIM for SES. Gmail-hosted inboxes often put that in Spam. To fix: verify a domain identity with DKIM, send from it, and request production access |
| 🟡 | Transcribe / Translate / Polly | Polly works. The other two are blocked on the Free plan, and fallbacks are in place |
| ✅ | S3 presigned uploads, Rekognition, lifecycle expiry | |
| 🟡 | IaC with SAM | Built with **CDK** instead (one-command deploy, same intent) |
| ✅ | CloudWatch | Lambda logs + Step Functions console |
| ✅ | Tests | **Round 9:** `node --test backend/tests/*.test.js` simulates the task workflow loop and checks every milestone fires in order (also for far-off deadlines, re-dated and finished tasks). There are no frontend tests |

---

## Shortest path to "everything green"

Everything left needs an AWS account change or a decision, not code:

1. **Email delivery:** verify a domain in SES (DKIM + SPF), switch `sesFromEmail` to an address on it, and request production access.
2. **Free-plan blocks:** ask AWS to lift the SCP / finish verification. Translate, Transcribe, Textract and Bedrock then switch on automatically, because every path is already in the code.
3. **Stretch items not started:** OTP / phone sign-in and SMS.
4. **Hosting:** connect the GitHub repo to Amplify for automatic deploys, and add the demo video link to the README.
