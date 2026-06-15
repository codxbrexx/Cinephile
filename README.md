---
title: Cinephile
emoji: 🎬
colorFrom: red
colorTo: slate
sdk: docker
app_port: 7860
pinned: false
---

# Cinephile — Movie & TV Streaming App


A modern movie and TV show streaming discovery app built with **React 18**, **Vite**, and **Tailwind CSS**. Browse trending content, filter by genre, search across titles, and watch directly in-browser — powered by a hybrid architecture of the **TMDB API** and a custom **Cinephile Streaming API** proxy.

## Preview

![Cinephile Preview](public/preview.png)

---

## Features

- **Hybrid API Architecture** — Integrates TMDB API for standard metadata/backdrops, and a direct Cinephile edge proxy for robust, direct-stream media content.
- **Dedicated Streaming Pages** — Dedicated browse layouts for **Movies**, **TV Shows**, and **Anime** (Anime has its own custom API route and navigation).
- **Collapsible Sidebar & Unified Header** — Smooth sidebar navigation showing genres and special categories, alongside a unified floating header with integrated live search, watchlist bookmark link, and account actions.
- **Interactive Video.js Player** — Custom HLS/DASH player (`VideoJsPlayer.jsx`) with quality controls (1080p, 720p, 480p, etc.), dynamic language audio switching, and fallbacks.
- **Acronym-Aware Query Expansion** — The search functionality uses parallel searches and query expansion to easily match acronyms (e.g. "S.W.A.T.") for accurate playable content discovery.
- **Multi-audio Tracks & Dubs** — Stream details page dynamically renders available dubs (e.g. Hindi, English, Original version) allowing one-click track changes.
- **User Authentication** — Secure login, signup, password-reset, and email verification powered by Firebase Auth.
- **Cloud-Synced Watchlist** — Save your favorite movies and shows to a personal, cloud-synced watchlist.
- **Continue Watching** — Tracks viewing progress automatically and displays a quick-resume row on the homepage synced with Firestore.
- **Dynamic SEO** — Auto-generated layout meta tags, page titles, and description tags updating dynamically per page context.
- **Infinite Scroll** — Grids load more items dynamically as you scroll down, with skeleton loader placeholders and error fallbacks.

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Framework | [React 18](https://react.dev/) + [Vite](https://vitejs.dev/) |
| Styling | [Tailwind CSS](https://tailwindcss.com/) |
| Routing | [React Router v6](https://reactrouter.com/) |
| Animations | [Framer Motion](https://www.framer.com/motion/) |
| Icons | [react-icons](https://react-icons.github.io/react-icons/) (Boxicons, FontAwesome, Feather) |
| Backend & DB | [Firebase](https://firebase.google.com/) (Auth, Firestore DB, Hosting) |
| Data APIs | [TMDB API](https://www.themoviedb.org/documentation/api) & [Cinephile API Proxy](/api/cinephile.js) |
| Media Player | Custom [Video.js](https://videojs.com/) player (supporting DASH & HLS) & [vidlink.pro](https://vidlink.pro/) iframe player |

---

## Getting Started

### Prerequisites

- Node.js v18+
- npm or yarn
- A free TMDB API key — [sign up here](https://www.themoviedb.org/signup)

### Installation

1. **Clone the repository:**
   ```bash
   git clone https://github.com/kweephyo-pmt/Cinephile_v2.git
   cd cinephile_v2
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Configure environment variables:**

   Create a `.env` file in the project root:
   ```env
   # TMDB Configuration
   VITE_TMDB_API=your_tmdb_api_key_here
   VITE_BASE_URL=https://api.themoviedb.org/3

   # Firebase Configuration
   VITE_FIREBASE_API_KEY=your_firebase_api_key
   VITE_FIREBASE_AUTH_DOMAIN=your_project_id.firebaseapp.com
   VITE_FIREBASE_PROJECT_ID=your_project_id
   VITE_FIREBASE_STORAGE_BUCKET=your_project_id.firebasestorage.app
   VITE_FIREBASE_MESSAGING_SENDER_ID=your_sender_id
   VITE_FIREBASE_APP_ID=your_app_id
   VITE_FIREBASE_MEASUREMENT_ID=your_measurement_id
   ```

   > The app uses Vite's `import.meta.env` — variable names **must** start with `VITE_`.

4. **Start the development server:**
   ```bash
   npm run dev
   ```

Running `npm run dev` starts both the local Vite server (at `http://localhost:5173`) and the mock Cinephile local API server shim (at `http://localhost:3000`) for development.

---

## Project Structure

```text
api/
└── cinephile.js                 # Vercel serverless edge-compatible proxy for Cinephile API
dev-api-server.mjs               # Local development API server shim (port 3000)
src/
├── App.jsx                      # Root router & route definitions
├── main.jsx                     # React entry point
├── index.css                    # Global styles + custom Tailwind rules
├── firebase.js                  # Firebase SDK & authentication config
├── components/
│   ├── AuthModal.jsx            # Reusable Authentication / Login / Signup Modal
│   ├── VideoJsPlayer.jsx        # Custom video player for DASH/HLS streams using Video.js
│   └── AdBanner.jsx             # Responsive ad placeholder/banner component
├── context/
│   └── WatchlistContext.jsx     # Global Watchlist Context
├── hooks/
│   ├── useCinephileHome.js      # Hook to fetch the Cinephile homepage layout & sections
│   ├── useCinephileDetail.js    # Hook to fetch detailed info for a single title
│   ├── useCinephileStream.js    # Hook to fetch direct stream resources, formats, & captions
│   └── useCinephileTab.js       # Hook to fetch category tabs (Movies, TV, Anime)
├── utils/
│   └── continueWatching.js      # Utility logic for Continue Watching syncing
└── pages/Home/
    ├── ParentComponent.jsx      # Layout route — sidebar + header wrapper & router Outlet
    ├── Header.jsx               # Floating header bar with search bar & account status
    ├── HomePage.jsx             # Legacy TMDB-based homepage
    ├── HeroBanner.jsx           # Legacy TMDB auto-advancing banner
    ├── Sidebar.jsx              # Collapsible icon sidebar with genre navigation
    ├── SearchPage.jsx           # Acronym-aware Live Search result view
    ├── WatchlistPage.jsx        # Watchlist dashboard
    ├── ResetPasswordPage.jsx    # Custom password reset page
    ├── EmailVerificationPage.jsx# Custom email verification page
    ├── SEO.jsx                  # Dynamic HTML meta tags helper
    ├── Fetcher.js               # TMDB API network fetcher functions
    ├── tmdb.js                  # TMDB category mappings and parameters
    ├── CinephileHome/           # Direct Cinephile integrations
    │   ├── CinephileHomePage.jsx # Cinephile home view (sections and banners)
    │   ├── CinephileMoviesPage.jsx # Cinephile movies page
    │   ├── CinephileTVPage.jsx  # Cinephile TV series page
    │   ├── CinephileAnimePage.jsx # Cinephile anime page
    │   ├── CinephileDetail.jsx  # Detailed view & player for Cinephile media
    │   ├── CinephileHero.jsx    # Banner slider for Cinephile homepage
    │   ├── CinephileSectionRow.jsx # Horizontal slider row for sections
    │   └── CinephileCard.jsx    # Individual media card components
    ├── Movie/
    │   ├── Movie.jsx            # TMDB Movies browse page (trending/filter)
    │   ├── MovieDetails.jsx     # TMDB Movie details & vidlink player page
    │   └── VideoPlayer.jsx      # TMDB movie iframe overlay player
    ├── TV/
    │   ├── Series.jsx           # TMDB TV shows browse page
    │   ├── TvDetails.jsx        # TMDB TV show details, seasons & episodes
    │   └── VideoPlayer.jsx      # TMDB show iframe overlay player
    ├── Person/
    │   └── PersonPage.jsx       # Biography and filmography list page
    └── reused/
        ├── DetailPageSkeleton.jsx # Layout placeholder loaders
        └── CastRow.jsx          # Cast listing horizontal row
```
