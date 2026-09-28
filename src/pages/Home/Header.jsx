import React, { useState, useEffect, useRef } from 'react';
import PropTypes from 'prop-types';
import { useSearchParams, useLocation, useNavigate } from 'react-router-dom';
import { BiSearch, BiBookmark, BiX } from 'react-icons/bi';
import { FaSignOutAlt, FaYoutube, FaTrophy } from 'react-icons/fa';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { auth, db } from '../../firebase';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';

const NAV_ITEMS = [
  { id: 'home', label: 'Home' },
  { id: 'movies', label: 'Movies' },
  { id: 'series', label: 'TV Shows' },
  { id: 'anime', label: 'Anime' },
  { id: 'leaderboard', label: '🏆 Rankings' },
];

const getCachedUser = () => {
  try {
    return JSON.parse(localStorage.getItem('cinephile_user')) ?? null;
  } catch {
    return null;
  }
};


function Header({ activePage, onNavigate, onOpenAuthModal }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const [user, setUser] = useState(getCachedUser);
  const [scrolled, setScrolled] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);
  const [searchValue, setSearchValue] = useState(searchParams.get('q') || '');
  const dropdownRef = useRef(null);

  const [photoError, setPhotoError] = useState(false);

  useEffect(() => {
    setPhotoError(false);
  }, [user?.photoURL]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      if (currentUser) {
        const cached = {
          uid: currentUser.uid,
          displayName: currentUser.displayName,
          email: currentUser.email,
          photoURL: currentUser.photoURL || null,
        };
        localStorage.setItem('cinephile_user', JSON.stringify(cached));

        // Sync photoURL & displayName to Firestore leaderboard document
        if (db && db.app) {
          setDoc(
            doc(db, 'leaderboard', currentUser.uid),
            {
              uid: currentUser.uid,
              displayName: currentUser.displayName || currentUser.email?.split('@')[0] || 'Cinephile User',
              photoURL: currentUser.photoURL || null,
              lastActive: serverTimestamp(),
            },
            { merge: true }
          ).catch((err) => console.warn('[Header] Sync leaderboard warning:', err));
        }
      } else {
        localStorage.removeItem('cinephile_user');
      }
      setPhotoError(false);
      setUser(currentUser);
    });
    return () => unsubscribe();
  }, []);

  const searchValueRef = useRef(searchValue);
  searchValueRef.current = searchValue;

  // Update input text when search parameter updates in URL
  useEffect(() => {
    const urlQuery = searchParams.get('q') || '';
    if (urlQuery.trim() !== searchValueRef.current.trim()) {
      setSearchValue(urlQuery);
    }
  }, [searchParams]);

  // Handle scroll to add backdrop blur
  useEffect(() => {
    const handleScroll = () => {
      if (window.scrollY > 15) {
        setScrolled(true);
      } else {
        setScrolled(false);
      }
    };
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setShowDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleLogout = async () => {
    try {
      await signOut(auth);
    } catch (error) {
      console.error('Logout error:', error);
    }
  };

  const handleSearchChange = (e) => {
    const val = e.target.value;
    setSearchValue(val);

    const params = new URLSearchParams(searchParams);
    if (val.trim()) {
      params.set('q', val);
    } else {
      params.delete('q');
    }

    navigate(
      `/search?${params.toString()}`,
      { replace: location.pathname === '/search' }
    );
  };

  const handleClearSearch = () => {
    setSearchValue('');
    const params = new URLSearchParams(searchParams);
    params.delete('q');
    navigate(
      `/search?${params.toString()}`,
      { replace: location.pathname === '/search' }
    );
  };

  const toggleDropdown = () => setShowDropdown((prev) => !prev);

  const getInitials = () => {
    if (user?.displayName) return user.displayName[0].toUpperCase();
    if (user?.email) return user.email[0].toUpperCase();
    return '?';
  };

  return (
    <header
      className={`fixed top-0 left-0 right-0 h-16 z-50 transition-all duration-300 flex items-center justify-between px-4 sm:px-8 select-none ${
        scrolled
          ? 'bg-[#070b14]/70 backdrop-blur-md shadow-lg shadow-black/20'
          : 'bg-gradient-to-b from-black/20 to-transparent'
      }`}
    >
      {/* Left side: Logo & Navigation Links */}
      <div className="flex items-center gap-10 md:gap-14 lg:gap-16">
        {/* Logo */}
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            onNavigate('home');
          }}
          className="flex items-center focus:opacity-90 transition-opacity"
        >
          <img
            src="/logo.svg"
            alt="Cinephile Logo"
            className="h-11 md:h-13 w-auto pointer-events-none"
            draggable="false"
          />
        </a>

        {/* Navigation items (Desktop only) */}
        <nav className="hidden md:flex items-center gap-6 lg:gap-8">
          {NAV_ITEMS.map(({ id, label }) => {
            const isActive = activePage === id;
            return (
              <button
                key={id}
                onClick={() => onNavigate(id)}
                className={`relative py-1 text-sm font-semibold transition-colors duration-200 focus:outline-none ${
                  isActive ? 'text-white' : 'text-gray-400 hover:text-white'
                }`}
              >
                {label}
                {isActive && (
                  <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-4/5 h-[2px] bg-red-500 rounded-full" />
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Right side: Search Input & Profile/Sign In */}
      <div className="flex items-center gap-3 sm:gap-4">
        {/* Search Bar Input (Desktop & Mobile on /search) */}
        <div className={`relative ${location.pathname === '/search' ? 'flex flex-1 max-w-[170px] sm:max-w-xs' : 'hidden md:block'}`}>
          <BiSearch className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 text-base pointer-events-none" />
          <input
            type="text"
            value={searchValue}
            onChange={handleSearchChange}
            placeholder="Search movies, TV shows..."
            className="w-full bg-white/[0.05] border border-white/10 hover:border-white/15 focus:border-red-500/50 text-white pl-9 pr-8 py-1.5 rounded-full text-xs placeholder-gray-500 transition-all duration-300 focus:outline-none focus:ring-1 focus:ring-red-500/30"
          />
          {searchValue && (
            <button
              onClick={handleClearSearch}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white transition-colors"
              aria-label="Clear Search"
            >
              <BiX className="text-lg" />
            </button>
          )}
        </div>

        {/* Mobile Search Icon (only when not on /search) */}
        {location.pathname !== '/search' && (
          <button
            onClick={() => onNavigate('search')}
            className="md:hidden text-gray-400 hover:text-white p-2 rounded-xl transition-colors focus:outline-none"
            aria-label="Search"
          >
            <BiSearch className="text-xl" />
          </button>
        )}

        {/* YouTube Subscribe Icon Button */}
        <a
          href="https://www.youtube.com/channel/UCnxUVlaorftoa3oAP4Z4yow?sub_confirmation=1"
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-center p-1.5 sm:p-2 rounded-xl bg-red-600/10 hover:bg-red-600/20 text-red-500 border border-red-500/20 hover:scale-105 active:scale-95 transition-all focus:outline-none shadow-md shadow-red-950/10"
          title="Subscribe on YouTube"
        >
          <FaYoutube className="text-base sm:text-lg" />
          <span className="hidden sm:inline text-[11px] sm:text-xs font-bold ml-1.5 pr-0.5">Subscribe</span>
        </a>

        {/* Profile Dropdown / Sign In Button */}
        {user ? (
          <div className="relative">
            <button
              onClick={toggleDropdown}
              className="flex items-center justify-center w-8 h-8 rounded-full overflow-hidden bg-red-600/20 border border-red-500/35 text-red-400 font-bold hover:scale-105 active:scale-95 transition-all cursor-pointer select-none focus:outline-none shadow-md shadow-red-950/20"
            >
              {user.photoURL && !photoError ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName || 'Profile'}
                  className="w-full h-full object-cover"
                  onError={() => setPhotoError(true)}
                  referrerPolicy="no-referrer"
                />
              ) : (
                getInitials()
              )}
            </button>

            {/* Dropdown Menu */}
            {showDropdown && (
              <div
                ref={dropdownRef}
                className="absolute right-0 mt-2.5 w-48 bg-[#0a0c12] border border-white/[0.08] rounded-xl shadow-xl py-2 z-50 origin-top-right animate-fadeIn"
              >
                <div className="px-4 py-2 border-b border-white/[0.05]">
                  <p className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">Logged in as</p>
                  <p className="text-white text-xs font-semibold truncate mt-0.5">
                    {user.displayName || user.email}
                  </p>
                </div>
                <button
                  onClick={() => {
                    onNavigate('watchlist');
                    setShowDropdown(false);
                  }}
                  className="w-full text-left px-4 py-2 text-xs text-gray-300 hover:text-white hover:bg-white/5 transition-colors font-medium flex items-center gap-2"
                >
                  <BiBookmark className="text-sm text-gray-400" /> My Watchlist
                </button>
                <div className="h-px bg-white/[0.05] my-1" />
                <button
                  onClick={() => {
                    handleLogout();
                    setShowDropdown(false);
                  }}
                  className="w-full text-left px-4 py-2 text-xs text-red-400 hover:text-red-300 hover:bg-red-500/10 transition-colors font-semibold flex items-center gap-2"
                >
                  <FaSignOutAlt className="text-sm" /> Log Out
                </button>
              </div>
            )}
          </div>
        ) : (
          <button
            onClick={onOpenAuthModal}
            className="flex items-center gap-1.5 bg-red-600 hover:bg-red-700 active:bg-red-800 text-white font-bold px-3 py-1 sm:px-4 sm:py-1.5 rounded-lg sm:rounded-xl text-xs sm:text-sm transition-all shadow-md shadow-red-950/20 hover:scale-105"
          >
            <span>Sign In</span>
          </button>
        )}
      </div>
    </header>
  );
}

Header.propTypes = {
  activePage: PropTypes.string.isRequired,
  onNavigate: PropTypes.func.isRequired,
  onOpenAuthModal: PropTypes.func.isRequired,
};

export default React.memo(Header);
