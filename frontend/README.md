# Milkar frontend

The React + TypeScript + Vite PWA for Milkar. Project overview, architecture and
deployment steps are in the [main README](../README.md) and [docs/deploy.md](../docs/deploy.md).

## Run locally

```bash
npm install
npm run dev      # http://localhost:5173
```

It needs a `.env.local` with the backend's outputs:

```
VITE_AWS_REGION=ap-southeast-2
VITE_USER_POOL_ID=<UserPoolId>
VITE_USER_POOL_CLIENT_ID=<UserPoolClientId>
VITE_API_URL=<ApiUrl>
VITE_GOOGLE_SIGNIN=true
```

## Other scripts

- `npm run build` — type-check and build the PWA into `dist/`
- `npm run lint` — ESLint

## Where things are

- `src/screens/` — Home, event board, task detail, updates, people, money, summary, inbox, profile, sign-in, join
- `src/components/` — task cards, modals, voice recorder, media preview, Ask Milkar chat, notification drawer, …
- `src/lib/` — API client, i18n, filters, validation, themes, uploads
- `src/contexts/` — auth and language state
