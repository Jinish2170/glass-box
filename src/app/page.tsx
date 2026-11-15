import ScanForm from "@/components/glass-box/ScanForm";

export default function Home() {
  return (
    <main className="min-h-screen bg-black flex flex-col items-center justify-center px-4 py-12">
      <div className="text-center mb-10 space-y-4">
        <h1 className="text-4xl sm:text-5xl font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-blue-400 to-purple-600">
          The Glass Box
        </h1>
        <p className="text-slate-400 text-lg max-w-xl mx-auto">
          See your website the way a customer on a phone does. Every finding comes with proof you can check yourself.
        </p>
      </div>
      <ScanForm />
    </main>
  );
}
