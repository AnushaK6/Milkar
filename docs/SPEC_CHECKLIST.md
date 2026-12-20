# Milkar: spec checklist

Status of every feature in `spec.md`, checked against the code on 2026-12-20.

Legend: ✅ done · 🟡 partly done or working around an account limit · ⬜ not started

Account limits behind most 🟡 items: the AWS project is on the **Free plan**. Translate, Transcribe, Comprehend and Textract are blocked by policy (SCP), and Bedrock is blocked until account verification finishes. Each of these AWS paths is still in the code, with a free fallback underneath it (see `docs/deploy.md`, "Running on the AWS Free plan").

---

## 1. Accounts and roles

| | Item | Notes |
|---|---|---|
| ✅ | Email + password sign-up/login (Cognito) | `AuthScreen`, Amplify Auth |
| 🟡 | Google sign-in | Button is hidden until `VITE_GOOGLE_SIGNIN=true`, because **no Google IdP is set up on the user pool**. To finish: create a Google OAuth client, then deploy with `-c googleClientId=… -c googleClientSecret=…` |
| ✅ | Profile: name, phone, preferred language | `ProfileScreen`, `PUT /profile` |
| ✅ | Phone visible to admins + people on the same task | `GET /events/{id}/members` shows the phone if it's you, you're an admin, visibility = all, or you share a task (unless visibility = none) |
| ✅ | Sign-up says who can see the phone | Visibility picker on sign-up and profile |
| ✅ | Invite while creating an event | Step 2 of Create event is the full invite panel: email invites, WhatsApp, share sheet, link and code |
| ✅ | Join by invite link or code → admin approves | `/join/:code`. The pending code survives sign-up. "Waiting for approval" banner; admins notified |
| ✅ | Roles per event in DynamoDB (Members table), not Cognito groups | |
| ✅ | Someone can be in many events at once | Home lists every event |
| ✅ | Creator/Admin/Member permissions table | Enforced server-side in events/tasks/notifications Lambdas |
| ✅ | Promote admins (creator + admin), demote (creator only) | `PeopleScreen` menu |
| ✅ | Pin announcements, end event | End event is **creator only** (round-1 decision); pin is admin |
| 🟡 | Delete event (creator only) | `DELETE /events/{id}` exists, **but there's no button in the UI** |
| ✅ | Delete my account | `ProfileScreen` → `DELETE /profile` |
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
| ✅ | Cancel task (poster/admin) | **Round 3:** UI button added (the backend already had it) |
| ✅ | Comments thread (updates/suggestions) | Text + photo/voice/file, edit/delete, translated per viewer |
| 🟡 | Audio-to-text | Browser speech everywhere you can record. Transcribe is kept as a fallback path |
| ✅ | Filters | Search, status, priority, timing (late, due today, next 24 h, no deadline), people (mine, posted, unclaimed, spots open), proof, follow-ups, and 4 sorts |
| ✅ | Natural-language actions instead of claim/unclaim | "Take this task", "I can't do this", "Need more people" |

## 3. Working on a task

| | Item | Notes |
|---|---|---|
| ✅ | One-tap claim; shared up to headcount; "2 of 4 filled" always visible | Card shows a fill bar and avatars |
| ✅ | DynamoDB claim lock: last spot goes to exactly one person, the other sees "just taken" | Conditional write → 409 "No spots left — just taken" |
| ✅ | Release ("I can't do this") reopens the spot immediately | |
| ✅ | Request more help (how many + why) → back to Needs people, "help requested", poster notified | |
| ✅ | Mark done with note / voice / photo / file / nothing | |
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
| ✅ | Email notifications | SES (sandbox: recipients must be verified) |
| ✅ | Reminders as deadlines approach | Step Functions + scheduler Lambda: approaching, unclaimed, deadline, escalation |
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
| ✅ | Spoken playback ("Listen") | Polly reads tasks, comments, announcements, proof notes, translated voice-note transcripts and the thank-you note. **Voice matches the speaker**: pitch is measured in the browser when a voice note is recorded (male/female), remembered per user, and used to pick Arjun (male) or Kajal (female) for Hindi/Indian English, and male/female voices for French, German, Spanish and Arabic. Chinese has only a female voice. Tamil, Telugu, Bengali and other languages Polly can't speak use the phone's voice, gender-matched where possible. Audio is cached in S3 by text+voice |
| 🟡 | More languages (stretch) | 8 languages selectable; quality depends on the fallback engine |
| 🟡 | "Use an i18n library" | Custom key table + DOM auto-translator instead of i18next. Same result, no extra dependency |

## 7. Reliability and privacy

| | Item | Notes |
|---|---|---|
| ✅ | Approaching-deadline reminders | Go to all members |
| ✅ | Quiet tasks: remind claimer → poster → admins → flag late (escalated) | |
| ✅ | Rekognition face detection: flagged photos visible only to poster/admins | |
| 🟡 | "Until they confirm it can be shown" | Flag hides the photo, **but there's no "OK to show" button** to clear it |
| ✅ | Edits inform affected people | |
| ✅ | Event data expires automatically after the event | Tasks, announcements and notifications get a DynamoDB `ttl` (event date + 180 days). S3 `events/` objects (photos, receipts, voice, read-aloud audio) expire after 180 days |
| ✅ | Profiles stay until deleted | |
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
| ✅ | Reminders for unsettled amounts after the event | Sent on end event |
| ✅ | Full detail to poster/admins, totals to others | |
| ✅ | Edits logged (audit trail) | |
| ✅ | Duplicate receipt flag | S3 ETag match |
| ✅ | Over-budget flag | Event budget + bar on Money tab |
| 🟡 | Receipt reading with Textract (stretch) | AnalyzeExpense is in the code, but the SCP blocks it; it switches itself off when denied |

## 9. AI suggestions

| | Item | Notes |
|---|---|---|
| 🟡 | Help fill task details | Done through the parser above. Bedrock is used once verified |
| ⬜ | Chatbot about what's happening in the event | `POST /ai/chat` exists (grounded in the board), **but there's no chat UI**, and it needs Bedrock |
| ⬜ | Task summarisation into crisp points | `POST /ai/summarize` exists, **but there's no button in the UI**, and it needs Bedrock |

## 10. Screens (spec "What the app looks like")

| | Item | Notes |
|---|---|---|
| ✅ | Mobile-first + bottom nav with five tabs | **Round 3:** Home · Board · Updates · People · Money, with an unread badge |
| ✅ | Home / event board, task detail, updates, people, money | Redesign: neutral violet/coral brand, Plus Jakarta Sans + Noto for Indian scripts, bottom-sheet dialogs, floating nav, skeleton loaders. **Each event has an occasion theme** (Celebration, Birthday, Wedding, New Year, Christmas, Festival, Get-together, Community drive, Sports day) that colours its screens |
| ✅ | Sign-in, profile, language selector, task creation with confirm step | |
| ✅ | Event settings for creator/admins | `EventEditModal` (name, dates, place, budget) |
| ✅ | Summary screen at the end | Personal note, stats, leaderboard, money |
| ✅ | Installable PWA | vite-plugin-pwa |

## 11. AWS stack

| | Item | Notes |
|---|---|---|
| ✅ | Amplify Hosting | **Not connected to GitHub**: deployed by zip upload. Connecting the repo would give auto-deploys |
| ✅ | Cognito, API Gateway (JWT authoriser) + Lambda, DynamoDB tables | Extra table: Expenses |
| ✅ | Step Functions lifecycle + scheduler | |
| 🟡 | EventBridge Scheduler for timers | Check that per-task schedules are created, not just the state machine waits |
| ✅ | SNS / SES notifications | |
| 🟡 | Transcribe / Translate / Polly | Polly works. The other two are blocked on the Free plan, and fallbacks are in place |
| ✅ | S3 presigned uploads, Rekognition, lifecycle expiry | |
| 🟡 | IaC with SAM | Built with **CDK** instead (one-command deploy, same intent) |
| ✅ | CloudWatch | Lambda logs + Step Functions console |

---

## Shortest path to "everything green"

1. **Face-flag clear:** add an "OK to show" button for poster/admins that sets `photoFlagged=false`.
2. **Delete event** button for the creator in event settings.
3. **Summarise** button on long task descriptions, and an **Ask Milkar** chat sheet on the board. Both should work once Bedrock is unblocked; add a rule-based fallback for the chat (e.g. "what's late?", "what am I on?").
4. **Google IdP** on the user pool.
5. Ask AWS to lift the SCP / finish verification. Translate, Transcribe, Textract and Bedrock then switch on automatically, because every path is already in the code.
