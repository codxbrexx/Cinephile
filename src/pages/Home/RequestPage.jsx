import { useState, useEffect, useMemo, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  FaFilm,
  FaTv,
  FaCheckCircle,
  FaSearch,
  FaTrashAlt,
  FaLock,
  FaShieldAlt,
  FaExclamationCircle,
} from 'react-icons/fa';
import { SiCrunchyroll } from 'react-icons/si';
import { BiPlus, BiTime, BiCheckDouble, BiSend, BiHelpCircle } from 'react-icons/bi';
import { MdOutlineFeedback, MdOutlineBugReport } from 'react-icons/md';
import {
  collection,
  addDoc,
  getDocs,
  doc,
  updateDoc,
  deleteDoc,
  query,
  where,
  limit,
  serverTimestamp,
} from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { auth, db } from '../../firebase';
import SEO from './SEO';
import { getApiBase } from '../../utils/cinephileCache';

const ADMIN_EMAILS = ['muntazirali2018@gmail.com'];

const CATEGORIES = [
  { id: 'movie', label: 'Movie', icon: FaFilm },
  { id: 'tv', label: 'TV Show', icon: FaTv },
  { id: 'anime', label: 'Anime', icon: SiCrunchyroll },
  { id: 'feature', label: 'Feature Idea', icon: MdOutlineFeedback },
  { id: 'bug', label: 'Report Issue', icon: MdOutlineBugReport },
];

const LANGUAGES = [
  'Hindi Dubbed',
  'Dual Audio (Hindi + English)',
  'English (Original)',
  'Tamil / Telugu',
  'Japanese (Subbed)',
  'Japanese (Hindi Dubbed)',
  'Any / Multiple Audio',
];

function formatTimeAgo(timestamp) {
  if (!timestamp) return 'Just now';
  const date = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
  const now = new Date();
  const diffSec = Math.floor((now - date) / 1000);

  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export default function RequestPage() {
  const [user, setUser] = useState(null);
  const [category, setCategory] = useState('movie');
  const [title, setTitle] = useState('');
  const [year, setYear] = useState('');
  const [language, setLanguage] = useState(LANGUAGES[0]);
  const [notes, setNotes] = useState('');
  const [contactName, setContactName] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [submitError, setSubmitError] = useState('');

  // Active view tab: 'request' | 'my_requests' | 'admin_inbox'
  const [activeTab, setActiveTab] = useState('request');

  // Requests list (only loaded for admin or for logged in user's history)
  const [requestsList, setRequestsList] = useState([]);
  const [feedLoading, setFeedLoading] = useState(false);
  const [filterType, setFilterType] = useState('all');
  const [filterStatus, setFilterStatus] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Track Auth
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      if (currentUser?.displayName) {
        setContactName(currentUser.displayName);
      }
    });
    return () => unsub();
  }, []);

  const isAdmin = useMemo(() => {
    return Boolean(user?.email && ADMIN_EMAILS.includes(user.email.toLowerCase().trim()));
  }, [user]);

  // Fetch Requests from Firestore
  const fetchRequests = useCallback(async () => {
    if (!db || !db.app) return;
    setFeedLoading(true);
    try {
      let q;
      if (isAdmin) {
        q = query(collection(db, 'requests'), limit(150));
      } else if (user?.uid) {
        q = query(collection(db, 'requests'), where('userId', '==', user.uid), limit(50));
      } else {
        setFeedLoading(false);
        return;
      }
      const snap = await getDocs(q);
      const items = snap.docs.map((docSnap) => ({
        id: docSnap.id,
        ...docSnap.data(),
      }));

      // Sort in memory by createdAt descending
      items.sort((a, b) => {
        const timeA = a.createdAt?.toMillis ? a.createdAt.toMillis() : new Date(a.createdAt || 0).getTime();
        const timeB = b.createdAt?.toMillis ? b.createdAt.toMillis() : new Date(b.createdAt || 0).getTime();
        return timeB - timeA;
      });

      setRequestsList(items);
    } catch (err) {
      console.warn('[RequestPage] Fetch requests error:', err);
    } finally {
      setFeedLoading(false);
    }
  }, [isAdmin, user]);

  useEffect(() => {
    if (activeTab === 'admin_inbox' || activeTab === 'my_requests') {
      fetchRequests();
    }
  }, [activeTab, fetchRequests]);

  // Handle Request Submission
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!title.trim()) {
      setSubmitError('Please enter a title or feature description.');
      return;
    }

    const lastSubTime = Number(localStorage.getItem('cinephile_last_req_time') || '0');
    if (Date.now() - lastSubTime < 15000) {
      setSubmitError('Please wait a few seconds before sending another request.');
      return;
    }

    setSubmitting(true);
    setSubmitError('');

    const newRequest = {
      title: title.trim(),
      category,
      year: year.trim() || null,
      language: category === 'feature' || category === 'bug' ? null : language,
      notes: notes.trim() || '',
      userName: contactName.trim() || user?.displayName || user?.email?.split('@')[0] || 'Anonymous',
      userEmail: user?.email || null,
      userId: user?.uid || null,
      status: 'pending',
      createdAt: serverTimestamp(),
    };

    let saved = false;

    // 1. Save directly to Firebase Firestore
    try {
      if (db && db.app) {
        const docRef = await addDoc(collection(db, 'requests'), newRequest);
        saved = true;
        setRequestsList((prev) => [
          {
            ...newRequest,
            id: docRef.id,
            createdAt: new Date(),
          },
          ...prev,
        ]);
      }
    } catch (firestoreErr) {
      console.warn('[RequestPage] Firestore write error:', firestoreErr);
    }

    // 2. Forward to backend fallback
    try {
      const base = getApiBase();
      await fetch(`${base}?action=submit_request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newRequest),
        signal: AbortSignal.timeout(5000),
      }).catch(() => null);
      saved = true;
    } catch (apiErr) {
      console.warn('[RequestPage] Backend fallback error:', apiErr);
    }

    setSubmitting(false);

    if (saved) {
      setSubmitted(true);
      try {
        localStorage.setItem('cinephile_last_req_time', String(Date.now()));
      } catch (saveErr) {
        console.warn('[RequestPage] LocalStorage save error:', saveErr);
      }
      setTitle('');
      setYear('');
      setNotes('');
      setTimeout(() => setSubmitted(false), 5000);
    } else {
      setSubmitError('Failed to send request. Please check your internet connection.');
    }
  };

  // Admin: Update Status
  const handleToggleStatus = async (item) => {
    if (!isAdmin || !db || !db.app) return;
    const nextStatus = item.status === 'added' ? 'pending' : 'added';

    setRequestsList((prev) =>
      prev.map((r) => (r.id === item.id ? { ...r, status: nextStatus } : r))
    );

    try {
      const docRef = doc(db, 'requests', item.id);
      await updateDoc(docRef, { status: nextStatus });
    } catch (err) {
      console.warn('[RequestPage] Status update error:', err);
    }
  };

  // Admin: Delete Request
  const handleDeleteRequest = async (id) => {
    if (!isAdmin || !db || !db.app) return;
    if (!window.confirm('Delete this request permanently?')) return;

    setRequestsList((prev) => prev.filter((r) => r.id !== id));

    try {
      const docRef = doc(db, 'requests', id);
      await deleteDoc(docRef);
    } catch (err) {
      console.warn('[RequestPage] Delete error:', err);
    }
  };

  // Filter requests
  const filteredRequests = useMemo(() => {
    return requestsList.filter((item) => {
      if (activeTab === 'my_requests') {
        const matchesUid = user?.uid && item.userId === user.uid;
        const matchesEmail = user?.email && item.userEmail === user.email;
        if (!matchesUid && !matchesEmail) return false;
      }

      if (filterType !== 'all' && item.category !== filterType) return false;
      if (filterStatus !== 'all' && item.status !== filterStatus) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchTitle = item.title?.toLowerCase().includes(q);
        const matchNotes = item.notes?.toLowerCase().includes(q);
        const matchUser = item.userName?.toLowerCase().includes(q);
        if (!matchTitle && !matchNotes && !matchUser) return false;
      }
      return true;
    });
  }, [requestsList, activeTab, user, filterType, filterStatus, searchQuery]);

  const myRequestsCount = useMemo(() => {
    if (!user) return 0;
    return requestsList.filter(
      (r) => (user.uid && r.userId === user.uid) || (user.email && r.userEmail === user.email)
    ).length;
  }, [requestsList, user]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
      className="min-h-screen bg-[#070b14] text-white pb-[calc(5rem+env(safe-area-inset-bottom))] md:pb-16 selection:bg-red-500/30"
    >
      <SEO
        title="Request Movies & TV Shows — Cinephile"
        description="Request your favorite movies, web series, or suggest improvements to Cinephile."
      />

      {/* Atmospheric gradient top — identical to Watchlist & Search pages */}
      <div className="relative pt-28 pb-6 px-4 sm:px-8">
        <div className="absolute inset-0 bg-gradient-to-b from-red-950/20 via-red-950/5 to-[#070b14] pointer-events-none" />
        <div className="absolute inset-0 bg-gradient-to-r from-red-900/10 via-transparent to-transparent pointer-events-none" />

        <div className="relative max-w-6xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          {/* Header Title with signature Red vertical accent bar */}
          <div className="flex items-center gap-3">
            <span className="w-1.5 h-8 bg-red-600 rounded-full inline-block shadow-[0_0_10px_rgba(220,38,38,0.5)] shrink-0" />
            <div>
              <h1 className="text-2xl md:text-3xl font-black tracking-tight text-white">Content Request</h1>
              <p className="text-gray-400 text-xs mt-0.5">Request missing movies, series, or report playback issues</p>
            </div>
          </div>

          {/* Navigation Tabs */}
          <div className="flex items-center gap-1.5 p-1 bg-white/[0.04] border border-white/10 rounded-xl self-start sm:self-auto text-xs">
            <button
              onClick={() => setActiveTab('request')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition-all cursor-pointer ${
                activeTab === 'request'
                  ? 'bg-red-600 text-white shadow-md shadow-red-600/30'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              <BiPlus className="text-sm" />
              <span>Request Form</span>
            </button>

            {user && (
              <button
                onClick={() => setActiveTab('my_requests')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition-all cursor-pointer ${
                  activeTab === 'my_requests'
                    ? 'bg-red-600 text-white shadow-md shadow-red-600/30'
                    : 'text-gray-400 hover:text-white'
                }`}
              >
                <span>My Requests</span>
                {myRequestsCount > 0 && (
                  <span className="px-1.5 py-0.2 bg-white/20 text-white text-[10px] rounded-full font-mono">
                    {myRequestsCount}
                  </span>
                )}
              </button>
            )}

            {isAdmin && (
              <button
                onClick={() => setActiveTab('admin_inbox')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition-all cursor-pointer border ${
                  activeTab === 'admin_inbox'
                    ? 'bg-amber-500/20 border-amber-500 text-amber-300'
                    : 'bg-transparent border-transparent text-amber-400 hover:text-amber-200'
                }`}
              >
                <FaShieldAlt className="text-xs" />
                <span>Admin Inbox</span>
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-4 sm:px-8">
        {/* ── TAB 1: Request Form ── */}
        {activeTab === 'request' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Form Container (7 cols) */}
            <div className="lg:col-span-7 bg-[#0d101a]/80 backdrop-blur-md border border-white/10 rounded-2xl p-5 sm:p-7 shadow-xl">
              {/* Category selector */}
              <div className="mb-6">
                <label className="block text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-2">
                  Select Category
                </label>
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                  {CATEGORIES.map((cat) => {
                    const Icon = cat.icon;
                    const isSelected = category === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setCategory(cat.id)}
                        className={`flex flex-col items-center justify-center p-2.5 rounded-xl border text-xs transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-red-600 border-red-500 text-white font-bold shadow-lg shadow-red-600/25'
                            : 'bg-white/[0.03] border-white/5 text-gray-400 hover:text-white hover:border-white/15'
                        }`}
                      >
                        <Icon className="text-base mb-1" />
                        <span className="text-[11px] truncate w-full text-center">{cat.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Input Form */}
              <form onSubmit={handleSubmit} className="space-y-4">
                {/* Title */}
                <div>
                  <label className="block text-xs font-semibold text-gray-300 mb-1.5">
                    {category === 'feature'
                      ? 'Feature Suggestion'
                      : category === 'bug'
                      ? 'Issue Summary'
                      : 'Movie / Show Title'}{' '}
                    <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={
                      category === 'movie'
                        ? 'e.g. Deadpool & Wolverine, Kalki 2898 AD...'
                        : category === 'tv'
                        ? 'e.g. Mirzapur Season 3, House of the Dragon...'
                        : category === 'anime'
                        ? 'e.g. Solo Leveling, Demon Slayer...'
                        : category === 'feature'
                        ? 'e.g. Add download button, subtitle sync shortcut...'
                        : 'e.g. Server buffering, missing episode 4...'
                    }
                    className="w-full bg-white/[0.04] border border-white/10 hover:border-white/15 focus:border-red-500 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-gray-500 transition-colors outline-none"
                  />
                </div>

                {/* Year & Audio Language */}
                {category !== 'feature' && category !== 'bug' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-gray-300 mb-1.5">
                        Release Year <span className="text-gray-500 font-normal">(Optional)</span>
                      </label>
                      <input
                        type="text"
                        maxLength={4}
                        value={year}
                        onChange={(e) => setYear(e.target.value.replace(/\D/g, ''))}
                        placeholder="e.g. 2024"
                        className="w-full bg-white/[0.04] border border-white/10 hover:border-white/15 focus:border-red-500 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-gray-500 transition-colors outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-gray-300 mb-1.5">
                        Preferred Audio
                      </label>
                      <select
                        value={language}
                        onChange={(e) => setLanguage(e.target.value)}
                        className="w-full bg-[#0d101a] border border-white/10 hover:border-white/15 focus:border-red-500 rounded-xl px-3 py-2.5 text-sm text-gray-200 outline-none cursor-pointer"
                      >
                        {LANGUAGES.map((lang) => (
                          <option key={lang} value={lang} className="bg-[#0d101a] text-white">
                            {lang}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                {/* Extra Notes */}
                <div>
                  <label className="block text-xs font-semibold text-gray-300 mb-1.5">
                    Additional Details / Links{' '}
                    <span className="text-gray-500 font-normal">(Optional)</span>
                  </label>
                  <textarea
                    rows={3}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder={
                      category === 'feature' || category === 'bug'
                        ? 'Explain details about this feature or issue...'
                        : 'e.g. Fast server please, 1080p, or IMDb link...'
                    }
                    className="w-full bg-white/[0.04] border border-white/10 hover:border-white/15 focus:border-red-500 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-gray-500 transition-colors outline-none resize-none"
                  />
                </div>

                {/* Sender Name if not logged in */}
                {!user && (
                  <div>
                    <label className="block text-xs font-semibold text-gray-300 mb-1.5">
                      Your Name <span className="text-gray-500 font-normal">(Optional)</span>
                    </label>
                    <input
                      type="text"
                      value={contactName}
                      onChange={(e) => setContactName(e.target.value)}
                      placeholder="Leave blank for Anonymous"
                      className="w-full bg-white/[0.04] border border-white/10 hover:border-white/15 focus:border-red-500 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-gray-500 transition-colors outline-none"
                    />
                  </div>
                )}

                {/* Error */}
                {submitError && (
                  <div className="flex items-center gap-2 p-3 rounded-xl bg-red-900/20 border border-red-500/30 text-red-400 text-xs">
                    <FaExclamationCircle className="shrink-0" />
                    <span>{submitError}</span>
                  </div>
                )}

                {/* Success alert */}
                <AnimatePresence>
                  {submitted && (
                    <motion.div
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      className="flex items-center gap-2.5 p-3 rounded-xl bg-emerald-950/30 border border-emerald-500/30 text-emerald-300 text-xs"
                    >
                      <FaCheckCircle className="text-emerald-400 shrink-0 text-sm" />
                      <span>Request submitted successfully. We will review and add it shortly.</span>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Submit button */}
                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="flex items-center justify-center gap-2 w-full sm:w-auto px-6 py-2.5 bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-semibold text-sm rounded-xl transition-all shadow-lg shadow-red-600/20 cursor-pointer active:scale-[0.98]"
                  >
                    {submitting ? (
                      <>
                        <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                        <span>Sending…</span>
                      </>
                    ) : (
                      <>
                        <BiSend className="text-base" />
                        <span>Submit Request</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>

            {/* Right Information Panel (5 cols) */}
            <div className="lg:col-span-5 space-y-4">
              {/* Guidelines card */}
              <div className="bg-[#0d101a]/80 backdrop-blur-md border border-white/10 rounded-2xl p-5 shadow-xl">
                <div className="flex items-center gap-2 text-white font-bold text-sm mb-3">
                  <BiHelpCircle className="text-red-500 text-lg" />
                  <span>How Requests Work</span>
                </div>
                <ul className="space-y-2.5 text-xs text-gray-400 leading-relaxed">
                  <li className="flex items-start gap-2">
                    <span className="text-red-400 font-bold">•</span>
                    <span><strong>Direct to Admin:</strong> Requests are delivered privately to the Cinephile team.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="text-red-400 font-bold">•</span>
                    <span><strong>Fast Processing:</strong> Most movie and series requests are added within 24 to 48 hours.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="text-red-400 font-bold">•</span>
                    <span><strong>Multi-Audio:</strong> Specify your preferred audio (Hindi Dubbed, Dual Audio, etc.) in the form.</span>
                  </li>
                </ul>
              </div>

              {/* Privacy badge */}
              <div className="flex items-start gap-3 bg-white/[0.02] border border-white/5 rounded-2xl p-4 text-xs text-gray-400">
                <FaLock className="text-gray-500 text-sm mt-0.5 shrink-0" />
                <p className="leading-relaxed">
                  Your request is completely private and is never shared with other users.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* ── TAB 2: User's Own Request History OR TAB 3: Admin Inbox ── */}
        {(activeTab === 'my_requests' || activeTab === 'admin_inbox') && (
          <div className="space-y-4">
            {/* Control / Filter Bar */}
            <div className="bg-[#0d101a]/80 backdrop-blur-md border border-white/10 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-red-500" />
                <h3 className="text-sm font-bold text-white">
                  {activeTab === 'admin_inbox' ? 'Admin Management Inbox' : 'My Requests'}
                </h3>
                <span className="text-xs font-mono text-gray-500">({filteredRequests.length})</span>
              </div>

              {/* Search & Status Filters */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <FaSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 text-xs pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search..."
                    className="bg-white/[0.04] border border-white/10 rounded-lg pl-8 pr-3 py-1 text-xs text-white placeholder-gray-500 outline-none focus:border-red-500"
                  />
                </div>

                <div className="flex items-center gap-1 bg-white/[0.04] p-0.5 rounded-lg border border-white/5 text-xs">
                  {['all', 'pending', 'added'].map((st) => (
                    <button
                      key={st}
                      onClick={() => setFilterStatus(st)}
                      className={`px-2.5 py-1 rounded-md capitalize font-medium transition-colors cursor-pointer ${
                        filterStatus === st
                          ? 'bg-red-600 text-white font-semibold'
                          : 'text-gray-400 hover:text-white'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>

                <select
                  value={filterType}
                  onChange={(e) => setFilterType(e.target.value)}
                  className="bg-[#0d101a] border border-white/10 rounded-lg px-2 py-1 text-xs text-gray-300 outline-none cursor-pointer"
                >
                  <option value="all">All Types</option>
                  <option value="movie">Movies</option>
                  <option value="tv">TV Shows</option>
                  <option value="anime">Anime</option>
                  <option value="feature">Features</option>
                  <option value="bug">Bugs</option>
                </select>
              </div>
            </div>

            {/* List */}
            {feedLoading ? (
              <div className="space-y-3">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-20 bg-white/[0.03] border border-white/5 rounded-xl animate-pulse" />
                ))}
              </div>
            ) : filteredRequests.length === 0 ? (
              <div className="p-12 text-center bg-[#0d101a]/50 border border-white/5 rounded-2xl">
                <p className="text-white font-semibold text-sm">No requests found</p>
                <p className="text-gray-500 text-xs mt-1">
                  {activeTab === 'my_requests'
                    ? 'You have not submitted any requests yet.'
                    : 'No requests match your current filters.'}
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredRequests.map((item) => {
                  const isCompleted = item.status === 'added';
                  return (
                    <div
                      key={item.id}
                      className="bg-[#0d101a]/80 border border-white/10 hover:border-white/20 rounded-xl p-4 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 mb-1">
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-white/10 text-gray-300">
                            {item.category}
                          </span>
                          {item.year && (
                            <span className="text-xs font-mono text-gray-400">({item.year})</span>
                          )}
                          {isCompleted ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-full">
                              <BiCheckDouble /> Added
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] text-amber-400/90 bg-amber-500/10 px-2 py-0.5 rounded-full">
                              <BiTime /> Pending Review
                            </span>
                          )}
                        </div>

                        <h4 className="text-white font-bold text-sm sm:text-base leading-snug">
                          {item.title}
                        </h4>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-400 mt-1">
                          {item.language && (
                            <span className="text-gray-300">🎧 {item.language}</span>
                          )}
                          {item.notes && (
                            <span className="text-gray-400 italic truncate max-w-md">&ldquo;{item.notes}&rdquo;</span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-gray-500 mt-1.5">
                          <span>By <strong className="text-gray-400">{item.userName}</strong></span>
                          {isAdmin && item.userEmail && (
                            <span className="text-gray-500">({item.userEmail})</span>
                          )}
                          <span>•</span>
                          <span>{formatTimeAgo(item.createdAt)}</span>
                        </div>
                      </div>

                      {/* Admin action buttons */}
                      {isAdmin && (
                        <div className="flex items-center gap-2 shrink-0 self-end sm:self-center pt-2 sm:pt-0">
                          <button
                            type="button"
                            onClick={() => handleToggleStatus(item)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                              isCompleted
                                ? 'bg-white/10 hover:bg-white/15 text-gray-300'
                                : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                            }`}
                          >
                            {isCompleted ? 'Mark Pending' : 'Mark Added'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteRequest(item.id)}
                            className="p-2 rounded-lg bg-red-600/10 hover:bg-red-600/20 text-red-400 transition-colors cursor-pointer"
                            title="Delete"
                          >
                            <FaTrashAlt className="text-xs" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </motion.div>
  );
}
