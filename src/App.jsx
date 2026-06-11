import { lazy } from 'react';
import { BrowserRouter as Router, Route, Routes } from 'react-router-dom';
import { Analytics } from '@vercel/analytics/react';
import { SpeedInsights } from '@vercel/speed-insights/react';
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
const MovieBoxHomePage = lazy(() => import('./pages/Home/MovieBoxHome/MovieBoxHomePage'));
const MovieBoxMoviesPage = lazy(() => import('./pages/Home/MovieBoxHome/MovieBoxMoviesPage'));
import { useSecurityHardening } from './hooks/useSecurityHardening';

const MovieBoxTVPage = lazy(() => import('./pages/Home/MovieBoxHome/MovieBoxTVPage'));
const MovieBoxAnimePage = lazy(() => import('./pages/Home/MovieBoxHome/MovieBoxAnimePage'));
const MovieBoxDetail = lazy(() => import('./pages/Home/MovieBoxHome/MovieBoxDetail'));
const TermsOfService = lazy(() => import('./pages/Home/TermsOfService'));
const DMCAPolicy = lazy(() => import('./pages/Home/DMCAPolicy'));

function App() {
  useSecurityHardening();
  return (
    <Router>
      <Routes>
        <Route element={<ParentComponent />}>
          <Route index element={<MovieBoxHomePage />} />
          <Route path="/movies" element={<MovieBoxMoviesPage />} />
          <Route path="/series" element={<MovieBoxTVPage />} />
          <Route path="/anime" element={<MovieBoxAnimePage />} />
          <Route path="/movies/watch/:slug" element={<MovieDetails />} />
          <Route path="/series/watch/:slug" element={<TvDetails />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/person/:id/:slug" element={<PersonPage />} />
          <Route path="/watchlist" element={<WatchlistPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/verify-email" element={<EmailVerificationPage />} />
          <Route path="/auth-action" element={<AuthActionPage />} />
          <Route path="/terms" element={<TermsOfService />} />
          <Route path="/dmca" element={<DMCAPolicy />} />
          {/* MovieBox collection routes */}
          <Route path="/moviebox" element={<MovieBoxHomePage />} />
          <Route path="/moviebox/movies" element={<MovieBoxMoviesPage />} />
          <Route path="/moviebox/tv" element={<MovieBoxTVPage />} />
          <Route path="/moviebox/anime" element={<MovieBoxAnimePage />} />
          <Route path="/watch/:slug" element={<MovieBoxDetail />} />
          <Route path="/moviebox/watch/:slug" element={<MovieBoxDetail />} />
          {/* Legacy detail URLs (auto-canonicalized in page components) */}
          <Route path="/movie/:slug" element={<MovieDetails />} />
          <Route path="/tv/:slug" element={<TvDetails />} />
        </Route>
      </Routes>
      <Analytics />
      <SpeedInsights />
    </Router>
  );
}

export default App;
