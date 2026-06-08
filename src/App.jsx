import { BrowserRouter as Router, Route, Routes } from 'react-router-dom';
import { Analytics } from '@vercel/analytics/react';
import { SpeedInsights } from '@vercel/speed-insights/react';
import ParentComponent from './pages/Home/ParentComponent';
import HomePage from './pages/Home/HomePage';
import Movie from './pages/Home/Movie/Movie';
import Series from './pages/Home/TV/Series';
import SearchPage from './pages/Home/SearchPage';
import MovieDetails from './pages/Home/Movie/MovieDetails';
import TvDetails from './pages/Home/TV/TvDetails';
import WatchlistPage from './pages/Home/WatchlistPage';
import ResetPasswordPage from './pages/Home/ResetPasswordPage';
import EmailVerificationPage from './pages/Home/EmailVerificationPage';
import PersonPage from './pages/Home/Person/PersonPage';
import AuthActionPage from './pages/Home/AuthActionPage';
import MovieBoxHomePage from './pages/Home/MovieBoxHome/MovieBoxHomePage';
import MovieBoxMoviesPage from './pages/Home/MovieBoxHome/MovieBoxMoviesPage';
import MovieBoxTVPage from './pages/Home/MovieBoxHome/MovieBoxTVPage';
import MovieBoxAnimePage from './pages/Home/MovieBoxHome/MovieBoxAnimePage';
import MovieBoxDetail from './pages/Home/MovieBoxHome/MovieBoxDetail';

function App() {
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
