import React, { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { FaArrowLeft } from 'react-icons/fa';
import { BiMoviePlay } from 'react-icons/bi';
import SEO from './SEO';

export default function DMCAPolicy() {
  const navigate = useNavigate();

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  return (
    <div className="min-h-screen bg-[#07080a] text-gray-200 py-16 px-4 md:px-8 selection:bg-red-500/30">
      <SEO title="DMCA Policy — Cinephile" />
      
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
          DMCA Copyright Policy
        </h1>

        <div className="space-y-8 text-sm md:text-base text-gray-400/90 leading-relaxed font-normal">
          <p className="text-gray-300">
            Cinephile respects the intellectual property rights of others. In accordance with the Digital Millennium Copyright Act ("DMCA"), we will respond expeditiously to claims of copyright infringement committed using our services that are reported to our designated copyright agent.
          </p>

          <section className="bg-white/[0.01] border border-white/5 rounded-2xl p-6 md:p-8">
            <h2 className="text-xl font-bold text-white mb-4">1. DMCA Notice Requirements</h2>
            <p className="mb-4">
              If you are a copyright owner, authorized to act on behalf of one, or authorized to act under any exclusive right under copyright, please report alleged copyright infringements by submitting a DMCA Notice of Alleged Infringement. Upon receipt of a valid notice, we will take whatever action we deem appropriate, including removal of the challenged content from our indexes.
            </p>
            <p className="mb-4 font-semibold text-gray-300">
              Your DMCA Notice must include the following information:
            </p>
            <ul className="list-decimal list-inside space-y-3 pl-2 text-sm">
              <li>Identify the copyrighted work that you claim has been infringed, or if multiple works, a representative list of the works.</li>
              <li>Identify the material that you claim is infringing (including specific URL link locations from our website) to enable us to locate it.</li>
              <li>Provide your contact information including mailing address, telephone number, and email address.</li>
              <li>Include a statement that you have a good faith belief that use of the material in the manner complained of is not authorized by the copyright owner, its agent, or the law.</li>
              <li>Include a statement that the information in the notification is accurate, and under penalty of perjury, that you are authorized to act on behalf of the owner of an exclusive right that is allegedly infringed.</li>
              <li>Provide a physical or electronic signature of a person authorized to act on behalf of the owner of the work.</li>
            </ul>
          </section>

          <section className="bg-[#ef4444]/5 border border-red-500/20 rounded-2xl p-6 md:p-8">
            <h2 className="text-xl font-bold text-red-400 mb-4">2. Submitting Takedown Claims</h2>
            <p className="mb-4 text-gray-300">
              All takedown requests should be sent to our designated Copyright Agent via email:
            </p>
            <div className="bg-black/40 border border-white/10 rounded-xl p-4 font-mono text-center text-sm md:text-base text-white">
              dmca@cinephile.live
            </div>
            <p className="mt-4 text-xs text-gray-500">
              Note: Emailing requests to the email above is the fastest way to get infringing indexing items removed. Sending requests to ISP or hosting partners may delay the removal process.
            </p>
          </section>

          <p className="text-xs text-gray-500 border-t border-white/5 pt-6 text-center">
            Disclaimer: Cinephile reserves the right to terminate access for users who are deemed to be repeat infringers under appropriate circumstances.
          </p>
        </div>
      </div>
    </div>
  );
}
