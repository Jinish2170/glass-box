// frontend/src/app/page.tsx
import AuditorTerminal from '@/components/glass-box/AuditorTerminal';

export default function Home() {
  return (
    <main className="min-h-screen bg-black flex flex-col items-center justify-center p-4">
      <div className="text-center mb-10 space-y-4">
        <h1 className="text-5xl font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-blue-400 to-purple-600">
          The Glass Box
        </h1>
        <p className="text-slate-400 text-lg max-w-xl mx-auto">
          See your business through the eyes of an AI Agent. 
          Scan your site to detect automation opportunities instantly.
        </p>
      </div>

      <AuditorTerminal />
    </main>
  );
}