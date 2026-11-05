import { lazy } from 'react';
import { BrowserRouter as Router, Route, Routes } from 'react-router-dom';
import ParentComponent from './pages/Home/ParentComponent';

const HomePage = lazy(() => import('./pages/Home/HomePage'));
const Movie = lazy(() => import('./pages/Home/Movie/Movie'));
const Series = lazy(() => import('./pages/Home/TV/Series'));
const SearchPage = lazy(() => import('./pages/Home/SearchPage'));
const MovieDetails = lazy(() => import('./pages/Home/Movie/MovieDetails'));
const TvDetails = lazy(() => import('./pages/Home/TV/TvDetails'));
const WatchlistPage = lazy(() => import('./pages/Home/WatchlistPage'));
const ResetPasswordPage = lazy(() => import('./pages/Home/ResetPasswordPage'));
const EmailVerificationPage = lazy(() => import('./pages/Home/EmailVerificationPage'));
const PersonPage = lazy(() => import('./pages/Home/Person/PersonPage'));
const AuthActionPage = lazy(() => import('./pages/Home/AuthActionPage'));
const CinephileHomePage = lazy(() => import('./pages/Home/CinephileHome/CinephileHomePage'));
const CinephileMoviesPage = lazy(() => import('./pages/Home/CinephileHome/CinephileMoviesPage'));
import { useSecurityHardening } from './hooks/useSecurityHardening';

const CinephileTVPage = lazy(() => import('./pages/Home/CinephileHome/CinephileTVPage'));
const CinephileAnimePage = lazy(() => import('./pages/Home/CinephileHome/CinephileAnimePage'));
const CinephileDetail = lazy(() => import('./pages/Home/CinephileHome/CinephileDetail'));
const TermsOfService = lazy(() => import('./pages/Home/TermsOfService'));
const DMCAPolicy = lazy(() => import('./pages/Home/DMCAPolicy'));
const LeaderboardPage = lazy(() => import('./pages/Home/CinephileHome/LeaderboardPage'));
const RequestPage = lazy(() => import('./pages/Home/RequestPage'));
import DomainAlertModal, { YoutubeSubscribePopup } from './components/DomainAlertModal';

function App() {
  // useSecurityHardening();
  return (
    <Router>
      {/* <DomainAlertModal /> */}
      {/* <YoutubeSubscribePopup /> */}
      <Routes>
        <Route element={<ParentComponent />}>
          <Route index element={<CinephileHomePage />} />
          <Route path="/movies" element={<CinephileMoviesPage />} />
          <Route path="/series" element={<CinephileTVPage />} />
          <Route path="/anime" element={<CinephileAnimePage />} />
          <Route path="/movies/watch/:slug" element={<MovieDetails />} />
          <Route path="/series/watch/:slug" element={<TvDetails />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/person/:id/:slug" element={<PersonPage />} />
          <Route path="/watchlist" element={<WatchlistPage />} />
          <Route path="/leaderboard" element={<LeaderboardPage />} />
          <Route path="/request" element={<RequestPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/verify-email" element={<EmailVerificationPage />} />
          <Route path="/auth-action" element={<AuthActionPage />} />
          <Route path="/terms" element={<TermsOfService />} />
          <Route path="/dmca" element={<DMCAPolicy />} />
          {/* Cinephile collection routes */}
          <Route path="/cinephile" element={<CinephileHomePage />} />
          <Route path="/cinephile/movies" element={<CinephileMoviesPage />} />
          <Route path="/cinephile/tv" element={<CinephileTVPage />} />
          <Route path="/cinephile/anime" element={<CinephileAnimePage />} />
          <Route path="/watch/:slug" element={<CinephileDetail />} />
          <Route path="/cinephile/watch/:slug" element={<CinephileDetail />} />
          {/* Legacy detail URLs (auto-canonicalized in page components) */}
          <Route path="/movie/:slug" element={<MovieDetails />} />
          <Route path="/tv/:slug" element={<TvDetails />} />
        </Route>
      </Routes>
    </Router>
  );
}

export default App;
