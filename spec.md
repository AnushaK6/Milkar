Milkar
Helping complete tasks and errands for event organizers
Background. Community events such as winter festivals, weddings, society celebrations and relief drives depend on volunteers doing dozens of small tasks: setting up, collecting, delivering and clearing. These tasks are usually assigned in group chats.
Problem. In group chats, tasks are easily buried, claimed twice or claimed by nobody, and an organiser often learns that something was dropped only when it is already too late. Members who speak another language or prefer voice are left out. and there is no easy way to confirm that a task is done without calling people one by one.
Who is affected. Every member of a volunteer group, especially whoever ends up chasing everyone.
Solution. A shared task board with accounts, where any member can post, claim, share, release and review tasks. The creator and admins manage the group. Tasks state how many people are needed, optionally require proof, and are translated into each member's language.
Accounts and roles
Sign-up and login: email and password or Google, through Cognito. The profile holds name, phone (visible to admins and people on the same task) and preferred language.
Joining an event: an invite link or code opens the join screen. The person signs in, then an admin approves them.
Roles are per event, stored in DynamoDB, not in Cognito groups, since someone can be an admin in one event and a member in another.


Creator
Admin
Member
Post, claim, release, request help, review own tasks
yes
yes
yes
Edit or cancel any task
yes
yes
own only
Approve or remove members
yes
yes
no
Promote admins
yes
yes
no
demote admins
yes
no
no
Pin announcements, end event
yes
yes
no
Delete event
yes
no
no

Features
Tasks
Create by voice or text in any supported language. A parser fills the fields and the poster confirms. → integrate AI to suggest
Fields: title, priority, deadline, location, people needed (small / medium / large or an exact number) and proof type (none, note, voice or photo). Display time of posting
A "Needs people" list at the top, sorted by priority then deadline, with late tasks highlighted. Other tabs: Claimed, Done, Mine.
Allow editing of task details, need to notify properly depending on state of the task
Allow commenting on the task, so ppl can give updates/suggestions
Audio to text feature
Working on a task
Claim in one tap. Several people can share a task up to its headcount, and "2 of 4 filled" is always visible.
Release with "I can't do this", and the spot reopens immediately.
Request more help: choose how many more and why. The task returns to "Needs people" marked "help requested", and the poster is notified.
Mark done with a note, voice note, photo or nothing.
Sections
Ongoing (Unclaimed (tasks actually not claimed by anyone or if there is any requirement of people to fill the headcount) / Claimed in progress shown in tags)
Completed (Approved shown with tag and pushed to bottom)
Mine taken, mine posted
Announcements/notes
Filters on checking tasks
Review
The poster is notified when a task is done and chooses Looks good (with kudos) or Needs fixing. Needs fixing creates a linked follow-up task which goes in the ongoing section unclaimed tag.
Communication
Announcements from any member, which admins can pin/delete.
Reminders as in-app and email notifications.
A thank-you note per member at the end, generated from the real record (tasks done, kudos).
Language
Every member sees the event in their language, with the original text kept below.
Each text is translated once per language and cached. Deadlines and headcounts are structured fields, so they are never changed in translation.
Voice notes are transcribed, then translated. Spoken playback is Hindi and English only, since Polly's only Indian languages are Hindi and Indian English. Other languages get text, with the phone's built-in text-to-speech as a fallback, which isn't an AWS service. 
Reliability
Reminder for tasks approaching the deadline.
The DynamoDB claim lock means the last spot goes to exactly one person.
Photos go through Rekognition face detection. A photo with faces is flagged and visible only to the poster and admins until they confirm it can be shown. It's a flag for review, not a check that the task was done.
Allow calls/display contact info so that ppl can easily follow up
User can edit tasks, etc, but needs to be informed
Privacy
Say at sign-up who can see the phone number.
Event data (tasks, photos, notes) expires automatically after the event.
Profiles stay until the user deletes them, so build a "delete my account" button.
Expense features
Requesting money
Before or during a task, a helper taps Need money, enters an amount and a reason ("Rs 1,500 for flowers"), and the request goes to the task's poster and admins.
The approver chooses Approve, Approve a different amount or Decline, with a reason.
Logging spend
The helper logs the amount spent, with a receipt photo or a note ("no bill from the flower stall") or none.
The app compares the logged amount with what was approved and flags it if it's higher.
Settling up
Each task shows spent, approved and still owed.
An event summary shows who is owed what and who is holding advance cash.
Settlement is marked manually ("paid back").
Reminders for unsettled amounts after the event.
Visibility and trust
Everything is recorded and visible to the poster and admins. Other members see only the totals.
Edits are logged so an amount can't be quietly changed.
A flag appears when the same receipt is uploaded twice or the total goes over budget.
AI suggestions
Integrate to help fill in details of task, similar to auto suggest
Chatbot that can fetch info related to happenings in the event
Task summarization, crisp points on what needs to be done instead of long verbose descriptions

NOTE: 
Instead of claim and unclaim, use natural language

User Journey and Requirements
The journey
1. Creating the event (Meera)
She signs up with email or Google, adds her name, phone and language, and taps Create event ("Winter Fest 2026", date, place). (and a person should also be able to be part of multiple events at the same time)
She gets an invite link and code to share.
She is the creator, and she makes two neighbours admins.
2. Joining (Ravi)
He opens the link, signs up, and picks English as his language.
He sees "Waiting for approval". An admin gets a notification, checks the name and approves.
3. Posting a task (anyone)
Meera taps the mic and says in Hindi: "Hall mein 40 kursiyan lagani hain, shaam 5 baje tak."
Transcribe turns it into text, a parser fills the fields, and a confirm screen shows: title, deadline, location, people needed (she picks Medium, 2-3), priority and proof type (photo).
She corrects anything and taps Post. The task is translated once for each language in the event.
4. Finding and claiming
Ravi opens the event home screen and sees Needs people at the top, sorted by priority and deadline, with the task in English and the original Hindi underneath. The card says "1 of 3 filled".
He taps Claim. If two people tap the last spot together, only one gets it and the other sees "just taken".
He can tap I can't do this at any time to release his spot with no blame.
5. Doing the work
Ravi opens the task and sees the details, who else is on it (with a call button) and a notes thread.
It's bigger than expected, so he taps Request more help, picks "2 more" and writes why. The task goes back to Needs people marked "help requested", and Meera is notified.
He needs to buy tape, so he taps Need money, enters Rs 300 with a reason. The poster approves it.
6. Quiet tasks
If Ravi's claim shows no progress by a set time, he gets a reminder. If he still doesn't respond, the poster is notified, and then the admins are, and the task is flagged if it's late.
7. Finishing and review
Ravi taps Done, adds a photo, and logs Rs 280 spent with a receipt photo. If the photo shows faces, it is flagged and only visible to Meera and admins until she clears it.
Meera is notified. She opens it and taps Looks good with kudos, or Needs fixing with a reason, which creates a follow-up task open to anyone.
8. During the event
Anyone can post an announcement ("Chai at 4"), and admins can pin it.
The Money tab shows requests waiting for approval, spent against budget, and who is owed what.
9. After the event
An admin ends the event. Each member gets a thank-you note built from their real record ("You finished 6 tasks and received 4 kudos").
Unsettled amounts get reminders, and people mark them settled ("paid by UPI").
Task data, photos and receipts expire automatically, while profiles remain until deleted.
What the app looks like
A mobile-first web app with a bottom navigation bar and five tabs:
Tab
Content
Home
Shows events. On clicking event, is shows needs people, Claimed, Done, and Mine, with filters for priority and late tasks. A large + button adds a task by voice or text.
Task detail
Details in your language with the original text below, who's on it, notes, claim or release, Request more help, Done.
Updates
Announcements and notifications (reminders, reviews, approvals).
People
Members with name and call button. Admins also see approvals, roles and remove member.
Money
Requests, spending, who is owed (visible to admins and posters).

Also: a sign-in and profile screen, a language selector, a task creation screen with the confirm step, an event settings page for the creator and admins, and a summary screen at the end.
Must work, should work, stretch
Must: sign-up, create and join an event with approval, post, claim, release, shared spots, done, review, escalation, and translation of text into two languages.
Should: voice posting, request more help, photo proof and face flag, announcements, money requests and expense tracking, and the thank-you note.
Stretch: receipt reading with Textract, Hindi voice playback of reminders, more languages and OTP.

AWS stack

Layer
Service
Frontend
Amplify
Accounts
Cognito user pool, with optional Google federation
API
API Gateway (Cognito authoriser) + Lambda
Data
DynamoDB tables: Users, Events, Members, Tasks, Claims, Updates, Translations
Claim lock
conditional write: increment claimed only while claimed < needed
Lifecycle
Step Functions: open → claimed → reminder → done → reviewed or follow-up → escalated
Timers
EventBridge Scheduler
Notifications
SNS (email, optional SMS) plus in-app
Language
Transcribe, Translate, Polly
Photos
S3 presigned uploads, Rekognition, lifecycle expiry
Demo visibility
CloudWatch and the Step Functions console

Tech stack
Layer
Choice
Why
Frontend
React + TypeScript + Vite, Tailwind, installable as a PWA
Fast to build, mobile-first. Use an i18n library so one set of screen strings can be translated into each language.
Hosting
Amplify Hosting
Deploys from GitHub and gives you a live link.
Auth
Cognito (email and Google), with Amplify's sign-in components
See the earlier discussion of phone sign-in.
API
API Gateway (HTTP API) with a Cognito authoriser, plus Lambda in TypeScript or Python
Use whichever the team knows best.
Data
DynamoDB with conditional writes for the claim lock and TTL for cleanup
The lock is the core of the project.
Workflows
Step Functions plus EventBridge Scheduler
Reminders, escalation, standby promotion, expense approvals.
Notifications
In-app first. SNS or SES email as a second channel (SES starts in a sandbox, so verify your test addresses).
Skip SMS unless you've tested it.
Language and files
Transcribe, Translate, Polly, S3, Rekognition
As discussed earlier.
Infrastructure as code
AWS SAM (open source, runs locally)
You can redeploy the whole stack in one command, and the judges' "runs on AWS" check is easy to show.
Observability
CloudWatch, plus the Step Functions console on screen in your video