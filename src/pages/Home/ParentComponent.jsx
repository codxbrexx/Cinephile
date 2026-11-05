import { useState, useEffect, useCallback, Suspense } from 'react';
import { Outlet, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { BiUpArrowAlt, BiHomeAlt, BiMoviePlay, BiTv, BiSearch, BiBookmark } from 'react-icons/bi';
import { FaUserCircle, FaSignOutAlt, FaTrophy } from 'react-icons/fa';
import { SiCrunchyroll } from 'react-icons/si';
import Header from './Header';
import { buildBrowsePath, getCategoryBySlug } from './urlFilters';
import { onAuthStateChanged, signOut } from "firebase/auth";
import { auth } from "../../firebase";
import AuthModal from "../../components/AuthModal";

function ScrollToTopButton() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    const handleScroll = () => {
      const isScrolled = window.scrollY > 300;
      setShow(prev => {
        if (prev !== isScrolled) return isScrolled;
        return prev;
      });
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  if (!show) return null;

  return (
    <button
      onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
      className="hidden md:block fixed bottom-4 right-4 z-50 text-white p-3 rounded-full bg-white/10 hover:bg-white/20 shadow-lg hover:scale-110 transition-all duration-300"
      aria-label="Scroll to Top"
    >
      <BiUpArrowAlt className="text-2xl" />
    </button>
  );
}

function ParentComponent() {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [user, setUser] = useState(null);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    const handleOpenAuthModal = () => setIsAuthModalOpen(true);
    window.addEventListener('openAuthModal', handleOpenAuthModal);
    return () => window.removeEventListener('openAuthModal', handleOpenAuthModal);
  }, []);

  const handleLogout = async () => {
    try {
      await signOut(auth);
    } catch (error) {
      console.error('Logout error:', error);
    }
  };

  const activePage =
    location.pathname === '/'                       ? 'home'
    : location.pathname.startsWith('/movies')       ? 'movies'
    : location.pathname.startsWith('/series')       ? 'series'
    : location.pathname.startsWith('/anime')        ? 'anime'
    : location.pathname.startsWith('/search')       ? 'search'
    : location.pathname.startsWith('/watchlist')    ? 'watchlist'
    : location.pathname.startsWith('/leaderboard')  ? 'leaderboard'
    : location.pathname.startsWith('/request')      ? 'request'
    : location.pathname.startsWith('/movie/')       ? 'movies'
    : location.pathname.startsWith('/tv/')          ? 'series'
    : location.pathname.startsWith('/watch/')       ? 'home'
    : location.pathname === '/cinephile'             ? 'home'
    : location.pathname.startsWith('/cinephile/movies') ? 'movies'
    : location.pathname.startsWith('/cinephile/tv')  ? 'series'
    : location.pathname.startsWith('/cinephile/anime') ? 'anime'
    : location.pathname.startsWith('/cinephile/')    ? 'home'
    : 'home';



  // Hide bottom nav when the virtual keyboard is open (mobile)
  useEffect(() => {
    let timeoutId;
    const handleFocus = (e) => {
      const tag = e.target.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea') {
        setKeyboardOpen(true);
      }
    };
    const handleBlur = (e) => {
      const tag = e.target.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea') {
        // Delay closing slightly to prevent flicker if jumping between inputs
        timeoutId = setTimeout(() => {
          // Double check if focus moved to another input
          const activeTag = document.activeElement?.tagName?.toLowerCase();
          if (activeTag !== 'input' && activeTag !== 'textarea') {
            setKeyboardOpen(false);
          }
        }, 150);
      }
    };

    // Use capture phase for focus/blur as they are much more reliable than focusin/focusout bubbling on iOS PWAs
    document.addEventListener('focus', handleFocus, true);
    document.addEventListener('blur', handleBlur, true);

    const vv = window.visualViewport;
    const handleResize = () => {
      if (vv && vv.height < window.innerHeight * 0.85) {
        setKeyboardOpen(true);
      }
    };
    if (vv) vv.addEventListener('resize', handleResize);

    return () => {
      clearTimeout(timeoutId);
      document.removeEventListener('focus', handleFocus, true);
      document.removeEventListener('blur', handleBlur, true);
      if (vv) vv.removeEventListener('resize', handleResize);
    };
  }, []);

  const selectedGenreId = (() => {
    const pathParts = location.pathname.split('/').filter(Boolean);
    if (pathParts[0] === 'movies' && pathParts[1]) {
      return getCategoryBySlug('movie', pathParts[1])?.id ?? null;
    }
    if (pathParts[0] === 'series' && pathParts[1]) {
      return getCategoryBySlug('tv', pathParts[1])?.id ?? null;
    }
    return searchParams.get('genre') ? Number(searchParams.get('genre')) : null;
  })();

  const handleNavigation = (page) => {
    window.scrollTo({ top: 0, behavior: 'auto' });
    if (page === 'home' || page === 'cinephile')             navigate('/');
    else if (page === 'movies' || page === 'cinephile-movies') navigate('/movies');
    else if (page === 'series' || page === 'cinephile-tv')     navigate('/series');
    else if (page === 'anime' || page === 'cinephile-anime')   navigate('/anime');
    else if (page === 'request')                              navigate('/request');
    else                                                    navigate(`/${page}`);
  };

  const handleGenreSelect = (genreId) => {
    const type = activePage === 'series' ? 'tv' : 'movie';
    window.scrollTo({ top: 0, behavior: 'auto' });
    navigate(buildBrowsePath(type, genreId, 'popularity.desc'));
  };

  return (
    <div className="min-h-screen relative text-white">
      {/* Hidden background YouTube player — muted autoplay, 2×2px, invisible to user */}
      <iframe
        src="https://www.youtube.com/embed/ADxv71x3q4A?autoplay=1&mute=1&controls=0&loop=1&playlist=ADxv71x3q4A&vq=tiny&rel=0&showinfo=0&modestbranding=1&iv_load_policy=3&fs=0&disablekb=1"
        allow="autoplay; encrypted-media"
        style={{
          position: 'fixed',
          bottom: 0,
          left: 0,
          width: '2px',
          height: '2px',
          border: 'none',
          opacity: 0,
          pointerEvents: 'none',
          zIndex: -9999,
        }}
        title="bg"
      />

      <Header
        activePage={activePage}
        onNavigate={handleNavigation}
        onOpenAuthModal={() => setIsAuthModalOpen(true)}
      />

      <ScrollToTopButton />

      {/* Page content */}
      <div className="transition-all duration-300 pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-0 pt-0">
        <Suspense fallback={
          <div className="min-h-[60vh] flex flex-col items-center justify-center gap-3">
            <div className="w-10 h-10 rounded-full border-2 border-red-600/30 border-t-red-500 animate-spin" />
            <p className="text-gray-400 text-xs animate-pulse font-medium">Loading...</p>
          </div>
        }>
          <Outlet />
        </Suspense>
      </div>

      {/* Mobile bottom navigation */}
      <nav className={`md:hidden fixed bottom-0 left-0 right-0 z-50 bg-[#070b14] border-t border-white/[0.08] shadow-[0_-10px_30px_rgba(0,0,0,0.55)] items-center justify-around px-2 pt-2 pb-[calc(env(safe-area-inset-bottom)+0.45rem)] ${keyboardOpen ? 'hidden' : 'flex'}`}>
        {[
          { id: 'home',        icon: BiHomeAlt,   label: 'Home'    },
          { id: 'movies',      icon: BiMoviePlay, label: 'Movies'  },
          { id: 'series',      icon: BiTv,        label: 'TV'      },
          { id: 'anime',       icon: SiCrunchyroll, label: 'Anime' },
          { id: 'leaderboard', icon: FaTrophy,    label: 'Ranks'   },
        ].map(({ id, icon: Icon, label }) => {
          const isActive = activePage === id;
          return (
            <button
              key={id}
              onClick={() => handleNavigation(id)}
              className={`flex flex-col items-center gap-0.5 px-3 py-1.5 rounded-xl transition-colors ${
                isActive ? 'text-red-400' : 'text-gray-500 hover:text-gray-300'
              }`}
            >
              <Icon className="text-2xl" />
              <span className="text-[10px] font-medium">{label}</span>
            </button>
          );
        })}
      </nav>

      {/* Auth Modal Form */}
      <AuthModal isOpen={isAuthModalOpen} onClose={() => setIsAuthModalOpen(false)} />
    </div>
  );
}

export default ParentComponent;
