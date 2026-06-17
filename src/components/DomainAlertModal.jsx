import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { FaBookmark, FaTimes, FaGlobe } from 'react-icons/fa';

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

            {/* Glowing Bookmark Icon */}
            <div className="mx-auto w-16 h-16 rounded-2xl bg-red-500/10 border border-red-500/20 flex items-center justify-center text-red-500 text-3xl mb-5 mt-2 animate-pulse">
              <FaBookmark />
            </div>

            {/* Title */}
            <h2 className="text-white text-2xl font-black tracking-tight mb-3">
              Domain Updated! 🚀
            </h2>

            {/* Main Domain Highlight Badge */}
            <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-red-500/10 border border-red-500/20 text-red-400 font-extrabold text-sm mb-5">
              <FaGlobe className="text-xs" />
              Main Domain: cinephile.live
            </div>

            {/* Description */}
            <p className="text-gray-300 text-xs sm:text-sm leading-relaxed mb-6 font-medium">
              Please <strong className="text-white font-bold">bookmark your domain cinephile.live</strong> (press <kbd className="px-1.5 py-0.5 rounded bg-white/10 border border-white/10 text-[10px] text-gray-200">Ctrl + D</kbd> or <kbd className="px-1.5 py-0.5 rounded bg-white/10 border border-white/10 text-[10px] text-gray-200">⌘ + D</kbd>) so you never lose access. Please note that <strong className="text-red-400 font-bold">this is the main domain: cinephile.live</strong>.
            </p>

            {/* Buttons */}
            <div className="flex flex-col gap-3">
              <button
                onClick={handleClose}
                className="w-full py-3.5 px-6 rounded-xl bg-red-600 hover:bg-red-700 active:bg-red-800 text-white font-black text-sm tracking-wide shadow-lg shadow-red-900/40 hover:shadow-red-900/50 transition-all flex items-center justify-center gap-2 transform active:scale-[0.98]"
              >
                I've Bookmarked It!
              </button>
              
              <button
                onClick={handleCopy}
                className="w-full py-2.5 px-6 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] active:bg-white/[0.12] border border-white/10 text-gray-300 hover:text-white font-bold text-xs tracking-wide transition-all transform active:scale-[0.98]"
              >
                Copy Link Address
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
