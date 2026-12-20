# Milkar: plan it together

**A shared task board for community events, in every member's language.**
Built on AWS for Amazon Winter Hacks 2026.

**Live app:** https://main.d4dnlouhizx2x.amplifyapp.com/#/
**Demo video:** _add YouTube link_
**Docs:** [Product spec](spec.md) · [Deploy guide](docs/deploy.md) · [Feature checklist](docs/SPEC_CHECKLIST.md)

---

## The problem

Weddings, birthdays, society festivals, winter fests and relief drives all run on dozens of small jobs: setting up chairs, buying flowers, collecting donations, clearing the hall. These jobs are usually handed out in a WhatsApp group, where:

- tasks get buried, claimed twice or claimed by nobody;
- the organiser finds out something was dropped when it is already too late;
- members who speak another language, or prefer voice, are left out;
- money spent on the event lives in someone's head;
- checking that a job is done means calling people one by one.

**Milkar** (Hindi for "together") replaces the group chat with one shared board that everyone can post to, pick from and see in their own language.

## What it does

| Area | What you can do |
| --- | --- |
| **Events and roles** | Sign up with email or Google. Create an event, invite people by link, code or email, and approve each joiner. Roles (creator, admin, member) are per event, so you can be an admin in one event and a member in another. Only approved members see event data. |
| **Posting tasks** | Type or speak a task in any language, e.g. *"Hall mein 40 kursiyan lagani hain, shaam 5 baje tak"*. Milkar fills in the title, deadline, place, headcount, priority and proof type, and you confirm before posting. |
| **Claiming** | "Take this task" in one tap. Tasks can need several people and always show "2 of 4 filled". The last spot goes to exactly one person; the other sees "just taken". "I can't do this" frees a spot, and "Need more people" sends the task back to the top. |
| **Proof and review** | Mark done with a note, photo, voice note or file. Photos showing faces (proof, comments, announcements, receipts) are hidden from everyone except the uploader, the task's poster and organisers until one of them taps "OK to show"; unsafe images are removed. The poster taps "Looks good" with kudos, or "Needs fixing", which creates a linked follow-up task. |
| **Reminders** | Each task runs a Step Functions workflow that reminds people as the deadline nears, then escalates to the poster and admins and flags the task as late. |
| **Language** | 14 languages. Tasks, comments, announcements, notifications and the whole interface show in each member's language, with the original underneath. "Listen" reads any text aloud with Amazon Polly in a voice matched to the poster. |
| **Money** | Ask for money with an amount and a reason; the poster or an admin approves, approves a different amount, or declines. Log spending with a receipt. Milkar flags overspending, duplicate receipts and going over budget, keeps an edit log, and shows who is owed what until it is settled. |
| **Wrap-up** | Ending an event sends every member a thank-you note built from their real record ("You finished 6 tasks and got 4 kudos"), in their language and ready to share. Unsettled money gets reminders. Event data expires automatically; profiles stay until deleted. |

Milkar is a mobile-first web app that installs as a PWA and also works on desktop.

## Architecture

```mermaid
flowchart LR
  U["React PWA<br/>(phones and desktop)"]
  AH["AWS Amplify Hosting<br/>CloudFront"]
  C["Amazon Cognito<br/>email + Google"]
  API["API Gateway HTTP API<br/>JWT authoriser"]
  L["AWS Lambda<br/>13 functions + shared layer"]
  D[("Amazon DynamoDB<br/>8 tables")]
  S3[("Amazon S3<br/>media bucket")]
  SF["AWS Step Functions<br/>TaskLifecycle · EventWrapUp"]
  SES["Amazon SES<br/>email"]
  ML["Polly · Rekognition<br/>Translate · Transcribe<br/>Bedrock · Textract"]

  AH -- serves --> U
  U -- sign-in --> C
  U -- API calls with JWT --> API
  API --> L
  L --> D
  L --> SF
  SF --> L
  L --> SES
  L --> ML
  L -- presigned URLs --> S3
  U -- direct upload / download --> S3
```

- The **frontend** is a React 19 + TypeScript + Vite + Tailwind PWA hosted on Amplify Hosting. It signs in through Cognito with the Amplify JS library.
- Every API call goes through an **API Gateway HTTP API** (66 routes) with a Cognito JWT authoriser, to **Lambda** functions written in Node.js 20.
- **DynamoDB** holds users, events, members, tasks, claims, updates, translations and expenses. Files go **directly from the browser to S3** through presigned URLs, so Lambdas never handle file bytes.
- **Step Functions** runs a lifecycle per task (a check → act or wait loop: "needs someone" alert, reminder, overdue flag, then the organisers) and an end-of-event wrap-up (a Map state that writes each member's thank-you note, then sends money reminders).
- The entire backend is one **AWS CDK** stack in `infrastructure/lib/milkar-stack.ts`.

## How we use AWS

| Service | What it does in Milkar |
| --- | --- |
| **AWS CDK** (open source) | Defines the whole backend as code; one `cdk deploy` builds or updates everything |
| **AWS SDK for JavaScript v3** (open source) | Modular clients used by every Lambda, packaged once in a shared layer |
| **Amplify JS + Amplify UI React** (open source) | Sign-up, sign-in, Google OAuth and tokens in the React app |
| **Amazon Cognito** | User pool with email/password and Google federation; custom attributes for language and phone visibility; pre-sign-up trigger links a Google login to an existing account |
| **AWS Secrets Manager** | Stores the Google OAuth client secret outside the template and git |
| **Amazon API Gateway** | HTTP API with a JWT authoriser that validates Cognito tokens |
| **AWS Lambda** | 13 Node.js 20 functions: events, tasks, reviews, expenses, notifications, media, voice, translations, AI, scheduler, wrap-up, profile and the Cognito trigger |
| **Amazon DynamoDB** | 8 on-demand tables. A conditional write is the claim lock; TTL expires event data; GSIs serve notifications and announcements; one table caches translations |
| **AWS Step Functions** | `TaskLifecycle` (reminders and escalation) and `EventWrapUp` (Map state, 5 members at a time, per-member retries) |
| **Amazon S3** | Presigned uploads for photos, voice notes, receipts and files; lifecycle expiry after 180 days; cache for Polly audio |
| **Amazon Rekognition** | `DetectFaces` flags photos of people; `DetectModerationLabels` removes unsafe images |
| **Amazon Polly** | Read-aloud in Hindi and Indian English (Kajal, Arjun) plus French, German, Spanish, Arabic and Chinese, matched to the speaker's voice |
| **Amazon SES** | Invite, reminder and thank-you emails; `GetEmailAddressInsights` checks addresses before inviting |
| **Amazon Translate** | First choice for translating content, cached once per language |
| **Amazon Transcribe** | Speech-to-text for voice tasks and voice notes |
| **Amazon Bedrock (Nova Lite)** | Task autofill, summaries, event chat and thank-you notes |
| **Amazon Textract** | Reads amounts from receipt photos (`AnalyzeExpense`) |
| **AWS Amplify Hosting** | Hosts the PWA on CloudFront |
| **Amazon CloudWatch** | Lambda logs; the Step Functions console shows each task's path |

### Running on the AWS Free plan

Our project is on the AWS Free plan, which blocks Translate, Transcribe, Textract and Comprehend, and keeps Bedrock off until account verification finishes. Every one of these is still called first; when it is unavailable, Milkar falls back automatically and switches back once the service is enabled:

| Feature | AWS service (preferred) | Fallback in use now |
| --- | --- | --- |
| Content translation | Amazon Translate, then Bedrock | MyMemory public MT API, cached in DynamoDB |
| Voice to text | Amazon Transcribe | Browser speech recognition while recording; audio still saved to S3 |
| Task autofill, chat, thank-you notes | Bedrock (Nova Lite) | Rule-based parser (Hindi, Hinglish, English) and template notes from real task records |
| Receipt reading | Textract | Amount typed by the helper, without the receipt cross-check |
| Read-aloud in other languages | Amazon Polly | Phone's built-in text-to-speech |

## Key design decisions

- **The claim lock is one DynamoDB write.** Claiming runs `UpdateItem` with the condition `claimedCount < :max`. If two people tap the last spot together, one write succeeds and the other gets a 409 ("just taken"). No lock service or queue.
- **Roles live in DynamoDB, not Cognito groups**, because the same person can be an admin in one event and a member in another.
- **Translate once, cache forever.** Each text is translated once per language and stored under a hash of the text plus the language. Deadlines and headcounts are structured fields, so they are never changed by translation. Reads wait at most 2.5 s for translations, then finish the rest in the background.
- **Privacy by default.** Only approved members see event data. Phone numbers are shown to organisers and people on the same task, per each user's choice. Tasks, photos and receipts expire about six months after the event; profiles stay until the user deletes them.
- **Removal keeps history.** A member who leaves or is removed is marked, not deleted, so tasks, comments and expenses keep their name.

## Repository layout

```
Milkar/
├── frontend/                 React + TypeScript + Vite PWA
│   └── src/
│       ├── screens/          Home, Event board, Task detail, Updates, People, Money, Summary, Auth, Profile, Join, Inbox
│       ├── components/       Task cards, modals, voice recorder, language menu, notification drawer, ...
│       ├── contexts/         Auth and language state
│       ├── lib/              API client, i18n, filters, validation, themes, uploads
│       └── config/           AWS and Amplify configuration
├── backend/
│   ├── functions/            One folder per Lambda: auth, events, tasks, reviews, expenses,
│   │                         notifications, media, voice, translations, ai, scheduler, wrapup
│   └── layers/shared/nodejs/ Shared helpers: DynamoDB, translation chain, email, summaries, wrap-up
├── infrastructure/           AWS CDK app (bin/app.ts, lib/milkar-stack.ts)
├── docs/
│   ├── deploy.md             Step-by-step deployment from the AWS Console and CloudShell
│   └── SPEC_CHECKLIST.md     Status of every feature in the spec
└── spec.md                   Product spec and user journey
```

## Run it yourself

Full step-by-step instructions are in [docs/deploy.md](docs/deploy.md). In short:

**Prerequisites:** an AWS account, Node.js 20, and a verified sender address in Amazon SES.

**1. Deploy the backend (from AWS CloudShell or any machine with AWS credentials)**

```bash
git clone https://github.com/AnushaK6/Milkar.git
cd Milkar/backend/layers/shared/nodejs && npm install
cd ../../../../infrastructure && npm install && npm run build
npx cdk bootstrap            # once per account and Region
npx cdk deploy --require-approval never \
  --context sesFromEmail=you@your-verified-domain.com
```

The stack prints `ApiUrl`, `UserPoolId`, `UserPoolClientId` and `MediaBucketName`. Optional context values: `myMemoryEmail` (raises the free translation quota) and `googleClientId` (enables Google sign-in; the secret goes in Secrets Manager as `milkar/google-oauth`).

**2. Run the frontend locally**

```bash
cd frontend
npm install
cat > .env.local <<EOF
VITE_AWS_REGION=ap-southeast-2
VITE_USER_POOL_ID=<UserPoolId>
VITE_USER_POOL_CLIENT_ID=<UserPoolClientId>
VITE_API_URL=<ApiUrl>
VITE_GOOGLE_SIGNIN=true
EOF
npm run dev                  # http://localhost:5173
```

**3. Host it on AWS Amplify:** connect the repo in the Amplify console, set the app root to `frontend`, and add the same `VITE_*` variables as environment variables.

To remove everything: `cd infrastructure && npx cdk destroy` (DynamoDB tables and the S3 bucket are retained; delete them in the console if needed).

Built for **Amazon Winter Hacks 2026** by WeMakeDevs.
