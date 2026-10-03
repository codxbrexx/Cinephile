import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { FaBookmark, FaTimes, FaGlobe, FaYoutube } from 'react-icons/fa';

export default function DomainAlertModal() {
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    // Show popup after 2.5 seconds on every page reload/mount
    const timer = setTimeout(() => {
      setIsOpen(true);
    }, 2500);
    return () => clearTimeout(timer);
  }, []);

  const handleClose = () => {
    setIsOpen(false);
  };

  const handleCopy = () => {
    navigator.clipboard.writeText('https://cinephile.live');
    alert('Domain URL copied to clipboard!');
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[999999] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md">
          {/* Backdrop Click Dismiss */}
          <div className="absolute inset-0" onClick={handleClose} />
          
          <motion.div
            initial={{ opacity: 0, scale: 0.92, y: 15 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.92, y: 15 }}
            transition={{ duration: 0.25, ease: [0.215, 0.610, 0.355, 1.000] }}
            className="relative w-full max-w-md bg-[#0a0e17]/95 border border-white/[0.08] rounded-3xl p-7 shadow-[0_25px_50px_-12px_rgba(239,68,68,0.15)] text-center overflow-hidden"
          >
            {/* Ambient Background Red Glow */}
            <div className="absolute top-0 left-1/2 -translate-x-1/2 -translate-y-1/2 w-48 h-48 bg-red-600/10 rounded-full blur-[80px]" />
            
            {/* Close Button */}
            <button
              onClick={handleClose}
              className="absolute top-4 right-4 p-1.5 rounded-full bg-white/[0.04] border border-white/10 text-gray-400 hover:text-white hover:bg-white/[0.08] transition-all"
            >
              <FaTimes className="text-sm" />
            </button>

            {/* Bookmark Icon */}
            <div className="mx-auto w-16 h-16 rounded-2xl bg-red-500/10 border border-red-500/20 flex items-center justify-center text-red-500 text-3xl mb-5 mt-2">
              <FaBookmark />
            </div>

            {/* Title */}
            <h2 className="text-white text-2xl font-bold tracking-tight mb-3">
              Domain Updated
            </h2>

            {/* Description */}
            <p className="text-gray-300 text-xs sm:text-sm leading-relaxed mb-6 font-medium">
              Please bookmark your main domain: <strong className="text-red-400 font-bold">cinephile.live</strong>
            </p>

            {/* Buttons */}
            <div className="flex flex-col gap-3">
              <button
                onClick={handleClose}
                className="w-full py-3 px-6 rounded-xl bg-red-600 hover:bg-red-700 active:bg-red-800 text-white font-bold text-sm tracking-wide shadow-lg shadow-red-900/40 hover:shadow-red-900/50 transition-all flex items-center justify-center gap-2 transform active:scale-[0.98]"
              >
                Close
              </button>
              
              <button
                onClick={handleCopy}
                className="w-full py-2.5 px-6 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] active:bg-white/[0.12] border border-white/10 text-gray-300 hover:text-white font-bold text-xs tracking-wide transition-all transform active:scale-[0.98]"
              >
                Copy Link
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

export function YoutubeSubscribePopup() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 3000);
    return () => clearTimeout(timer);
  }, []);

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="yt-popup"
          initial={{ opacity: 0, y: 40, scale: 0.92 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 30, scale: 0.94 }}
          transition={{ duration: 0.4, ease: [0.34, 1.56, 0.64, 1] }}
          style={{ position: 'fixed', bottom: '24px', right: '24px', zIndex: 99998, width: '320px' }}
        >
          <div
            className="relative rounded-2xl overflow-hidden border border-white/10 shadow-[0_20px_60px_rgba(0,0,0,0.7)]"
            style={{ background: 'linear-gradient(135deg,#12131e 0%,#0f172a 60%,#1a0a0a 100%)' }}
          >
            {/* Top red accent bar */}
            <div className="h-[3px] w-full" style={{ background: 'linear-gradient(90deg,#ff0000,#ff5555,#ff0000)' }} />

            <div className="p-4">
              {/* Close button */}
              <button
                onClick={() => setVisible(false)}
                className="absolute top-3 right-3 w-6 h-6 rounded-full bg-white/10 hover:bg-white/20 text-white/40 hover:text-white flex items-center justify-center transition-all"
                aria-label="Close popup"
              >
                <FaTimes size={10} />
              </button>

              {/* Header */}
              <div className="flex items-center gap-3 mb-3">
                <div className="w-10 h-10 rounded-xl bg-red-500 flex items-center justify-center shadow-sm flex-shrink-0">
                  <FaYoutube className="text-white text-xl" />
                </div>
                <div>
                  <p className="text-white font-bold text-sm leading-tight">
                    Enjoying Cinephile?
                  </p>
                </div>
              </div>

              {/* Message */}
              <p className="text-white/70 text-[12px] whitespace-nowrap mb-3 font-normal">
                Developer's channel — please support, guys! ❤️
              </p>

              {/* Subscribe button */}
              <motion.a
                href="https://www.youtube.com/@Muntazir-Ali?sub_confirmation=1"
                target="_blank"
                rel="noopener noreferrer"
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
                animate={{ boxShadow: ['0 2px 8px rgba(239,68,68,0.2)', '0 4px 12px rgba(239,68,68,0.35)', '0 2px 8px rgba(239,68,68,0.2)'] }}
                transition={{ boxShadow: { repeat: Infinity, duration: 1.8, ease: 'easeInOut' } }}
                className="flex items-center justify-center gap-2 w-full py-2.5 rounded-xl bg-red-500 hover:bg-red-600 active:bg-red-700 text-white font-semibold text-xs tracking-wide no-underline transition-colors"
                style={{ textDecoration: 'none' }}
              >
                <FaYoutube className="text-base" />
                Subscribe on YouTube
              </motion.a>

              {/* Maybe later */}
              <button
                onClick={() => setVisible(false)}
                className="block w-full text-center text-white/25 hover:text-white/50 text-[11px] mt-2 transition-colors bg-transparent border-none cursor-pointer"
              >
                Maybe later
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
