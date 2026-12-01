# IndSure Advisor

**AI-Powered Health Insurance Policy Analysis Platform**

Decision-first insurance review. No chatbots. No upsell. No storage after analysis.

## 🚀 Features

- **Policy Analysis**: Upload your health insurance policy PDF and get an AI-powered sufficiency verdict in 60 seconds
- **Policy Comparison**: Compare up to 4 policies side-by-side with detailed feature analysis
- **Coverage Calculator**: Calculate optimal insurance coverage based on your profile, city, and needs
- **Detailed Reports**: Get comprehensive reports with gap analysis, cost context, and recommendations

## 📋 Prerequisites

- Node.js 18+ and npm
- Google Gemini API Key ([Get one here](https://makersuite.google.com/app/apikey))

## 🛠️ Setup Instructions

### 1. Clone and Install

```bash
git clone <repository-url>
cd IndSure-Advisor-main
npm install
```

### 2. Enable the secret-scanning hook

Do this before your first commit. It blocks staged changes containing DB
passwords, API keys or tokens, and is not enabled automatically by `git clone`:

```bash
git config core.hooksPath .githooks
```

### 3. Run the Application (local database, fake data)

Needs Node 22 (see `.nvmrc`) and Docker Desktop running. No `.env` is needed.

```bash
npm install && npm install --prefix backend && npm install --prefix frontend && npm install --prefix scripts/dev-db
npm run db:start     # local Supabase in Docker (first time: then npm run db:reset for fake data)
npm run dev          # backend + frontend against the local database
```

- Open http://127.0.0.1:5412 and sign in as `advisor@example.test` (password in `scripts/dev-db/README.md`)
- Backend API: http://127.0.0.1:5000 (the dev server forwards `/api` to it)
- Gemini, Cashfree, mail, WhatsApp and analytics are off, and any `.env` in the folder is ignored

### 4. Running against the real database (only when you mean to)

`npm run dev:against-prod` starts the backend with the repo-root `.env`, which points at the
shared database that beta and production use. Real customers' data, real Gemini spend.

```bash
cp .env.example .env   # fill in real values; never commit .env
npm run dev:against-prod
npm run dev:client     # in a second terminal
```

`.env.example` lists every setting the code reads and marks the ones production needs.
`npm run check:env` (also run in CI) fails if the code reads a setting that is not listed.
Vite reads frontend variables from `frontend/client/.env`, not the repo root.

## 📁 Project Structure (Frontend / Backend split)

The repo is split into **frontend** and **backend** so you can deploy the React app (e.g. on Vercel) and the API separately.

```
codetoshare/
├── frontend/            # React + Vite app (deploy to Vercel)
│   ├── client/         # App source: index.html, src/, public/
│   ├── package.json    # Frontend-only deps & scripts
│   ├── vite.config.ts
│   └── README.md       # Vercel deploy & local dev
├── backend/            # Express API
│   ├── server/         # API: index.ts, routes.ts, services, data
│   ├── package.json    # Backend-only deps & scripts
│   └── README.md       # Run & deploy backend
├── shared/             # Shared types/schemas (if needed by both)
└── uploads/            # Temporary uploads (backend; auto-cleaned)
```

### Run frontend only (e.g. after deploying backend elsewhere)

```bash
cd frontend && npm install && npm run dev
```

Set `VITE_API_URL` to your backend URL when building for production (see `frontend/README.md`).

### Run backend only

`cd backend && npm run dev` starts the same local setup as the repo root (backend and frontend,
local database). For the backend alone against the real database (repo-root `.env`):

```bash
cd backend && npm install && npm run dev:against-prod
```

### Deploy frontend on Vercel

1. In Vercel, set **Root Directory** to `frontend`.
2. Add env var **VITE_API_URL** = your backend URL (e.g. `https://api.yourdomain.com`).
3. Deploy. Build command: `npm run build`; output: `dist/`.

## 🔌 API Endpoints

### POST `/api/analyze`
Analyze a health insurance policy PDF.

**Request**: Multipart form data with `file` field (PDF)

**Response**: Policy analysis with sufficiency verdict, gaps, and recommendations

### POST `/api/extract-policy`
Extract policy data from PDF for comparison.

**Request**: Multipart form data with `policy_pdf` field

**Response**: Structured policy data

## 🧪 Testing

Run TypeScript type checking:
```bash
npm run check
```

## 🐛 Troubleshooting

### Server won't start
- Check if port 5000 is already in use
- Verify `.env` exists and has `GEMINI_API_KEY` set
- Check Node.js version: `node --version` (should be 18+)

### API errors
- Verify your Gemini API key is valid and has quota remaining
- Check the server console for detailed error messages
- Ensure uploaded files are valid PDFs

### TypeScript errors
- Most TypeScript errors are type-checking only and won't prevent runtime
- The application uses React 19 which may have some type compatibility issues with older type definitions

## 📝 Notes

- Files uploaded are automatically deleted after processing
- No data is stored permanently - all analysis is done in real-time
- The application uses Gemini 3 Pro Preview for AI analysis
- Deterministic verdict logic ensures consistent results

## 🔒 Privacy

- All file uploads are processed and immediately deleted
- No user data is stored on the server
- Analysis is performed in real-time without persistence

## 📄 License

MIT

## 🤝 Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

---

**Built with**: React, TypeScript, Express, Google Gemini AI, Vite, Tailwind CSS

