# Milkar — Cloud Deployment Guide

Everything runs entirely in the AWS Console and AWS CloudShell.
You do not need the AWS CLI, SAM CLI, or any credentials on your local machine.

---

## Overview of what you'll do

| Step | Where | What |
|------|-------|------|
| 1 | AWS Console | Enable Bedrock model access |
| 2 | AWS Console | Verify your SES sender email |
| 3 | GitHub | Push the code to a repository |
| 4 | AWS CloudShell | Bootstrap CDK and deploy the backend |
| 5 | CloudFormation Console | Copy the output values |
| 6 | AWS Amplify Console | Connect GitHub, set env vars, deploy frontend |
| 7 | Browser | Test the live app |

Total time: about 30–40 minutes.

---

## Running on the AWS Free plan (no Translate / Transcribe / Bedrock)

On a Free-plan project, Amazon Translate, Transcribe and Comprehend are blocked by
a service control policy, and Bedrock stays unavailable until account
verification completes. Milkar still delivers every spec feature by falling back
to free, no-key alternatives, and switches back to the AWS service automatically
once it becomes available. No code change is needed.

| Feature | Uses when available | Free fallback in use now |
|---|---|---|
| Content translation (tasks, comments, announcements, notifications) | Amazon Translate → Bedrock | MyMemory public MT API, called from Lambda and cached per language in the Translations table |
| UI labels | (none) | Hand-written Hindi; other languages translated once and cached on the device |
| Voice → text | Amazon Transcribe | Browser speech recognition, live while you record. The audio is still saved to S3 as the voice note |
| Task autofill, chatbot, thank-you notes | Bedrock (Nova Lite) | Rule-based parser, rule-based chatbot, and a thank-you note written from a template using real task records |
| Spoken playback | Amazon Polly (Hindi + Indian English, voice Kajal) | Phone's built-in text-to-speech for other languages |

MyMemory allows 5,000 characters per day anonymously. Each text is translated
only once per language, so this is usually enough for a demo. To raise the
limit to 50,000 characters per day, deploy with a contact email:
`npx cdk deploy -c myMemoryEmail=you@example.com`.

---

## Step 1 — Enable Bedrock model access (optional — skip on the Free plan)

The AI features (task autofill, chatbot, thank-you notes) use Amazon Nova Lite.

1. Open the AWS Console in your project's Region (**Asia Pacific (Sydney) — ap-southeast-2**).
   Milkar calls Bedrock only in this Region: a project can't make cross-Region calls.
2. Go to **Amazon Bedrock** → **Model access** (left sidebar)
3. Click **Modify model access**
4. Tick **Amazon Nova Lite** (and Nova Pro if you want)
5. Click **Next → Submit**

If Nova Lite isn't offered in your Region, the app keeps using its built-in fallbacks (rule-based parser, chat answers and summaries, template thank-you notes).

---

## Step 2 — Verify your SES sender email

The app sends reminder emails and thank-you notes from an address you own.

1. Stay in region **ap-southeast-2**
2. Go to **Amazon SES** → **Verified identities** → **Create identity**
3. Choose **Email address**, type the email you want to send from
4. Click **Create identity**, then open your inbox and click the confirmation link
5. The status changes to **Verified** — keep this email handy for Step 4

> **Sandbox limit:** New accounts can only send to other verified addresses.
> For a demo this is fine — just verify any test recipient emails too.
> To send to anyone, [request SES production access](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html) (takes 1–2 days).

---

## Step 3 — Push the code to GitHub

CloudShell will clone from GitHub to get the code.

1. Create a free account at [github.com](https://github.com) if you don't have one
2. Create a new **public** repository called `amazong` (or any name)
3. On your local machine, open a terminal in `/home/anusha/Documents/Milkar` and run:

```bash
git init
git add .
git commit -m "Initial commit"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/milkar.git
git push -u origin main
```

Replace `YOUR_USERNAME` with your GitHub username.

> **Tip:** If this is your first time using git on this machine:
> ```bash
> git config --global user.name "Your Name"
> git config --global user.email "your@email.com"
> ```

---

## Step 4 — Deploy the backend from CloudShell

AWS CloudShell is a full Linux terminal inside the AWS Console — no credentials needed, it uses your session automatically.

### Open CloudShell

1. In the AWS Console (make sure you're in **ap-southeast-2**)
2. Click the **CloudShell** icon in the top navigation bar (looks like `>_`)
3. Wait about 30 seconds for the shell to start

### Clone the repository

```bash
git clone https://github.com/YOUR_USERNAME/milkar.git
cd milkar
```

### Install Node.js 20 (CloudShell ships with an older version)

```bash
# Install nvm
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
source ~/.bashrc

# Install and use Node 20
nvm install 20
nvm use 20
node --version   # should print v20.x.x
```

### Install dependencies

```bash
# Install infrastructure dependencies
cd infrastructure
npm install

# Install the shared Lambda layer dependencies
cd ../backend/layers/shared/nodejs
npm install
cd ../../../..
```

### Bootstrap CDK (one-time per account/region)

CDK needs an S3 bucket and some IAM roles in your account to store deployment assets.
This only needs to be done once ever for your account.

```bash
cd infrastructure
npx cdk bootstrap aws://$(aws sts get-caller-identity --query Account --output text)/ap-southeast-2
```

You will see output ending in `✅ Environment aws://XXXXXXXXXXXX/ap-southeast-2 bootstrapped`.

### Deploy

Replace `noreply@your-verified-email.com` with the email you verified in Step 2.

```bash
npx cdk deploy --require-approval never \
  --context sesFromEmail=noreply@your-verified-email.com
```

This takes about 3–5 minutes. You'll see resources being created in real time.

When it finishes you'll see a block like this:

```
✅  MilkarStack

Outputs:
MilkarStack.ApiUrl            = https://xxxxxxxxxx.execute-api.ap-southeast-2.amazonaws.com
MilkarStack.UserPoolId        = ap-southeast-2_XXXXXXXXX
MilkarStack.UserPoolClientId  = xxxxxxxxxxxxxxxxxxxxxxxxxx
MilkarStack.MediaBucketName   = milkar-media-XXXXXXXXXXXX
```

**Copy these four values** — you'll need them in Step 6.

> If CloudShell times out mid-deploy (it has a 20-minute idle limit), just re-run `npx cdk deploy` — CDK is idempotent and will continue from where it stopped.

---

## Step 5 — Verify the deployment (optional but recommended)

In the AWS Console:

- **CloudFormation** → **Stacks** → `MilkarStack` → **Outputs** tab — the same four values
- **DynamoDB** → **Tables** — you should see 8 tables: `milkar-users`, `milkar-events`, etc.
- **Lambda** → **Functions** — you should see 12 functions starting with `amazong-`
- **API Gateway** → **APIs** → `milkar-api` — click it to see all the routes
- **Cognito** → **User pools** → `milkar-users`

---

## Step 6 — Deploy the frontend with Amplify

### Connect your repository

1. Go to **AWS Amplify** → **Deploy an app**
2. Choose **GitHub** → **Authorize AWS Amplify** (approve the GitHub OAuth popup)
3. Select your `amazong` repository and the `main` branch
4. Click **Next**

### Configure the build

On the **App settings** page:

- **App root directory:** `frontend`

Amplify will auto-detect Vite. If it asks for a build command, use:
```
npm run build
```
And output directory: `dist`

### Add environment variables

Still on the app settings page, scroll to **Environment variables** and add these four (from Step 4):

| Key | Value |
|-----|-------|
| `VITE_USER_POOL_ID` | `ap-southeast-2_XXXXXXXXX` |
| `VITE_USER_POOL_CLIENT_ID` | `xxxxxxxxxxxxxxxxxxxxxxxxxx` |
| `VITE_API_URL` | `https://xxxxxxxxxx.execute-api.ap-southeast-2.amazonaws.com` |

### Deploy

Click **Save and deploy**. Amplify will:
1. Pull your code from GitHub
2. Run `npm install && npm run build`
3. Deploy the `dist/` folder to a CloudFront CDN

After 2–3 minutes you get a URL like `https://main.xxxxxxxxxx.amplifyapp.com`.

> **Every time you push to GitHub**, Amplify automatically rebuilds and redeploys. No manual steps needed after this.

---

## Step 7 — Test the app

Open your Amplify URL in a browser (or on your phone — it's a PWA).

**Test flow:**
1. **Sign up** — enter name, email, password, choose language
2. Check your email for the **confirmation code**, enter it
3. You're in — tap **Create Event**
4. Enter event name and date, tap **Create event** — copy the invite code
5. Tap **+ (add task)** → type a description → tap **Fill form with AI**
6. Review the AI-filled form, tap **Post task**
7. The task appears under **Needs People** — tap **I'll take this**

**To test multi-user:**
- Open the app in an incognito window or another device
- Sign up with a different email
- Tap **Join Event**, enter the invite code
- The first user (admin) sees a notification to approve — go to **People** tab

---

## Updating the backend

After changing any Lambda code, go back to CloudShell:

```bash
cd milkar
git pull
cd infrastructure
npx cdk deploy --require-approval never --context sesFromEmail=noreply@your-email.com
```

CDK detects only what changed and updates those Lambdas — typically under a minute.

---

## Updating the frontend

Just push to GitHub:

```bash
git add .
git commit -m "your change"
git push
```

Amplify detects the push and redeploys automatically.

---

## Costs

All services used are either free tier or very low cost for a demo:

| Service | Free tier |
|---------|-----------|
| Cognito | 50,000 MAU/month free |
| API Gateway | 1 million requests/month free (12 months) |
| Lambda | 1 million requests + 400k GB-sec/month free (always) |
| DynamoDB | 25 GB storage + 25 RCU/WCU free (always) |
| S3 | 5 GB free (12 months) |
| CloudFront (Amplify) | 1 TB transfer free (12 months) |
| SES | 3,000 messages/month free (12 months) |
| Translate | 2 million chars/month free (12 months) |
| Bedrock Nova Lite | No free tier — ~$0.0006 per 1k input tokens |
| Step Functions | 4,000 state transitions/month free (always) |

A demo with 10 users and 100 tasks will cost under $1/month, almost entirely from Bedrock AI calls.

---

## Teardown

To delete all resources when you no longer need them:

```bash
# In CloudShell
cd milkar/infrastructure
npx cdk destroy
```

This deletes the CloudFormation stack and all resources inside it.
DynamoDB tables and S3 bucket are set to `RETAIN` so your data is not lost — delete them manually from the console if needed.

---

## Troubleshooting

| Problem | Fix |
|---------|-----|
| `cdk bootstrap` fails: access denied | Your project may need IAM permissions enabled — go to your project settings in AWS Console and check that you have admin access |
| Lambda returns 500 | Go to **CloudWatch → Log groups → /aws/lambda/milkar-tasks** and look at the error |
| API returns 401 | Sign out of the app and sign in again — your Cognito token expired |
| AI features fail (Bedrock 403) | Model access not enabled — redo Step 1 |
| Email not received | Check SES → **Suppression list** (recipient may be suppressed); also check spam folder |
| Amplify build fails | Check the build log in Amplify console — usually a missing env var |
| Translations not working | AWS Translate is billed per character from the first call; check IAM permissions on the Lambda role |
