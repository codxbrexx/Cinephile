import React, { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { FaArrowLeft } from 'react-icons/fa';
import { BiMoviePlay } from 'react-icons/bi';
import SEO from './SEO';

export default function TermsOfService() {
  const navigate = useNavigate();

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  return (
    <div className="min-h-screen bg-[#07080a] text-gray-200 py-16 px-4 md:px-8 selection:bg-red-500/30">
      <SEO title="Terms of Service — Cinephile" />
      
      <div className="max-w-4xl mx-auto">
        {/* Back navigation */}
        <button
          onClick={() => navigate(-1)}
          className="flex items-center gap-2 text-sm text-gray-400 hover:text-white mb-8 transition-colors group font-semibold"
        >
          <FaArrowLeft className="group-hover:-translate-x-1 transition-transform" />
          Go Back
        </button>

        {/* Brand */}
        <div className="flex items-center gap-3 mb-6">
          <div className="w-12 h-12 rounded-2xl bg-red-600/20 flex items-center justify-center border border-red-500/10">
            <BiMoviePlay className="text-red-500 text-3xl" />
          </div>
          <span className="text-3xl font-black text-white tracking-tight">
            Cine<span className="text-red-500">phile</span>
          </span>
        </div>

        <h1 className="text-4xl font-extrabold text-white tracking-tight leading-none mb-8 border-b border-white/5 pb-4">
          Terms of Service
        </h1>

        <div className="space-y-8 text-sm md:text-base text-gray-400/90 leading-relaxed font-normal">
          <p className="text-gray-300">
            Last Updated: June 11, 2026. Welcome to Cinephile. By accessing or using our streaming application, you agree to comply with and be bound by the following Terms of Service. Please read them carefully.
          </p>

          <section className="bg-white/[0.01] border border-white/5 rounded-2xl p-6 md:p-8">
            <h2 className="text-xl font-bold text-white mb-4">1. Content Usage & Streaming Restrictions</h2>
            <p className="mb-4">
              All streaming media, video content, posters, designs, audio tracks, metadata, and visual assets delivered through Cinephile are intended solely for personal, non-commercial entertainment.
            </p>
            <p className="font-semibold text-red-400/90">
              You are strictly prohibited from copying, ripping, saving, downloading, distributing, mirroring, broad-casting, or creating derivative works from any content hosted on or streamed through this platform.
            </p>
          </section>

          <section className="bg-white/[0.01] border border-white/5 rounded-2xl p-6 md:p-8">
            <h2 className="text-xl font-bold text-white mb-4">2. Prohibition of Scraping & Automation</h2>
            <p className="mb-4">
              Cinephile employs advanced anti-scraping and server-side rate limits. Any automated attempt to query, fetch, index, scrape, frame, or collect information from our database or stream servers is a violation of these terms.
            </p>
            <p>
              Specifically, you agree not to use any spiders, robots, custom scrapers, headers spoofing scripts, or terminal commands to automate queries to our API endpoints (including `/api/*`). Violations will trigger automated security responses, including permanent IP-level address blocking.
            </p>
          </section>

          <section className="bg-[#ef4444]/5 border border-red-500/20 rounded-2xl p-6 md:p-8">
            <h2 className="text-xl font-bold text-red-400 mb-4">3. Security Hardening & Client Protection</h2>
            <p className="mb-4 text-gray-300">
              For security, copyright enforcement, and system integrity, Cinephile implements client-side protection modules. By using the site, you acknowledge and agree that:
            </p>
            <ul className="list-disc list-inside space-y-2 text-sm text-gray-400">
              <li>Attempts to inspect page source, run debugger loops, or hook console outputs are restricted.</li>
              <li>Certain keyboard shortcuts, drag-and-drop actions, and standard text selection are deactivated to protect intellectual property.</li>
              <li>Site access and media streams will automatically suspend if browser developer tools (Inspect Element / DevTools console) are detected.</li>
            </ul>
          </section>

          <section className="bg-white/[0.01] border border-white/5 rounded-2xl p-6 md:p-8">
            <h2 className="text-xl font-bold text-white mb-4">4. Account and Registration</h2>
            <p>
              Access to some features, such as building a Watchlist or saving continue watching progress, requires registration. You agree to provide accurate registration information and keep your account details secure. Sharing accounts or bypassing verification measures is prohibited.
            </p>
          </section>

          <p className="text-xs text-gray-500 border-t border-white/5 pt-6 text-center">
            If you do not agree to these terms, you must immediately cease using Cinephile. For any inquiries regarding streaming license exceptions, please contact our support team.
          </p>
        </div>
      </div>
    </div>
  );
}
