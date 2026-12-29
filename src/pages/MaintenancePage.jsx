function MaintenancePage() {
  return (
    <main className="relative min-h-screen w-full overflow-hidden bg-[#070b14] text-white font-sans flex items-center justify-center px-6 py-12">
      {/* Subtle ambient glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 flex items-center justify-center"
      >
        <div className="h-[360px] w-[360px] sm:h-[480px] sm:w-[480px] rounded-full bg-[#E50914]/15 blur-[120px]" />
      </div>

      {/* Subtle dot grid texture */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.04]"
        style={{
          backgroundImage: 'radial-gradient(#ffffff 1px, transparent 1px)',
          backgroundSize: '28px 28px',
        }}
      />

      <section className="relative z-10 flex w-full max-w-lg flex-col items-center rounded-3xl border border-white/10 bg-white/[0.03] px-8 py-12 text-center shadow-2xl backdrop-blur-xl sm:px-12 sm:py-14">
        <img
          src="/cinephile.svg"
          alt="Cinephile"
          className="mb-6 h-16 w-16 select-none drop-shadow-[0_0_24px_rgba(229,9,20,0.45)]"
        />

        <span className="mb-5 inline-flex items-center gap-2 rounded-full border border-[#E50914]/30 bg-[#E50914]/10 px-4 py-1.5 text-xs font-medium uppercase tracking-widest text-red-400">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#E50914] opacity-75" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-[#E50914]" />
          </span>
          Maintenance
        </span>

        <h1 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">
          Website Under Maintenance
        </h1>

        <p className="mt-4 max-w-sm text-sm leading-relaxed text-zinc-400 sm:text-base">
          We&apos;re currently performing scheduled maintenance to improve your experience. Please check back soon.
        </p>

        <div className="mt-8 h-1 w-28 overflow-hidden rounded-full bg-white/10">
          <div className="h-full w-1/2 rounded-full bg-gradient-to-r from-[#FF2D3B] via-[#E50914] to-[#B20710]" />
        </div>

        <p className="mt-6 text-xs tracking-wide text-zinc-500">
          &copy; {new Date().getFullYear()} Cinephile
        </p>
      </section>
    </main>
  );
}

export default MaintenancePage;
