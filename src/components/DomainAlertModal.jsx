import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { FaTools, FaTimes } from 'react-icons/fa';

export default function DomainAlertModal() {
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    // Show popup after 1.5 seconds on every page reload/mount
    const timer = setTimeout(() => {
      setIsOpen(true);
    }, 1500);
    return () => clearTimeout(timer);
  }, []);

  const handleClose = () => {
    setIsOpen(false);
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
            className="relative w-full max-w-sm bg-[#0a0e17]/95 border border-white/[0.08] rounded-3xl p-6 shadow-[0_25px_50px_-12px_rgba(245,158,11,0.15)] text-center overflow-hidden"
          >
            {/* Ambient Background Amber Glow */}
            <div className="absolute top-0 left-1/2 -translate-x-1/2 -translate-y-1/2 w-48 h-48 bg-amber-500/10 rounded-full blur-[80px]" />

            {/* Close Button */}
            <button
              onClick={handleClose}
              className="absolute top-4 right-4 p-1.5 rounded-full bg-white/[0.04] border border-white/10 text-gray-400 hover:text-white hover:bg-white/[0.08] transition-all cursor-pointer"
            >
              <FaTimes className="text-sm" />
            </button>

            {/* Tools Icon */}
            <div className="mx-auto w-14 h-14 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-500 text-2xl mb-4 mt-2">
              <FaTools />
            </div>

            {/* Title */}
            <h2 className="text-white text-xl font-bold tracking-tight mb-2">
              Service Notice
            </h2>

            {/* Description */}
            <p className="text-gray-300 text-xs sm:text-sm leading-relaxed mb-5 font-medium px-2">
              Currently, only <strong className="text-amber-400 font-semibold">Movies</strong> are working. TV Shows and Anime are under maintenance.
            </p>

            {/* Close Button */}
            <button
              onClick={handleClose}
              className="w-full py-2.5 px-6 rounded-xl bg-amber-500 hover:bg-amber-600 active:bg-amber-700 text-black font-bold text-xs tracking-wide shadow-lg shadow-amber-900/20 transition-all cursor-pointer transform active:scale-[0.98]"
            >
              Understood
            </button>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
