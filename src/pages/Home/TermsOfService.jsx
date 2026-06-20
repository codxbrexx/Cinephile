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
            <h2 className="text-xl font-bold text-white mb-4">2. Account and Registration</h2>
            <p>
              Access to some features, such as building a Watchlist or saving continue watching progress, requires registration. You agree to provide accurate registration information and keep your account details secure. Sharing accounts or bypassing verification measures is prohibited.
            </p>
          </section>

          <section className="bg-white/[0.01] border border-white/5 rounded-2xl p-6 md:p-8">
            <h2 className="text-xl font-bold text-white mb-4">3. Google User Data & OAuth</h2>
            <p className="mb-4">
              Cinephile uses Google OAuth 2.0 solely for the purpose of user authentication. We access only the following information from your Google account:
            </p>
            <ul className="list-disc pl-6 mb-6 space-y-2 text-gray-300">
              <li>
                <strong className="text-white">Email address</strong> — used to identify and create your Cinephile account
              </li>
              <li>
                <strong className="text-white">Display name and profile picture</strong> — used to personalise your in-app experience
              </li>
            </ul>

            <h3 className="text-lg font-semibold text-white mb-2">How We Use Your Data</h3>
            <p className="mb-6">
              Your Google account information is used exclusively to authenticate you and display your profile within the app. We do not use your data for advertising, profiling, or any purpose beyond account management.
            </p>

            <h3 className="text-lg font-semibold text-white mb-2">Data Sharing</h3>
            <p className="mb-6">
              We do not sell, share, or disclose your Google user data to any third parties. Your data is processed only by Firebase Authentication (a Google LLC service) as our secure authentication provider.
            </p>

            <h3 className="text-lg font-semibold text-white mb-2">Data Storage & Security</h3>
            <p className="mb-6">
              Your data is stored securely through Firebase Authentication using industry-standard encryption. All communication between your browser and our servers is encrypted via HTTPS. We do not retain Google OAuth tokens after your session ends.
            </p>

            <h3 className="text-lg font-semibold text-white mb-2">Data Retention & Deletion</h3>
            <p>
              Your account data is retained as long as your account remains active. You may request the deletion of your account and all associated data at any time by emailing <a href="mailto:support@cinephile.live" className="text-red-400 hover:underline">support@cinephile.live</a>. We will process deletion requests within 30 days.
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
