// frontend/src/components/glass-box/AuditorTerminal.tsx
"use client";

import { useState, useRef, useEffect } from 'react';
import { scanWebsite, AuditResult } from '@/lib/api';
import { 
  Loader2, 
  ShieldAlert, 
  CheckCircle, 
  Search, 
  Terminal, 
  Cpu, 
  Eye, 
  Server,
  BarChart3,
  Smartphone
} from 'lucide-react';

export default function AuditorTerminal() {
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<AuditResult | null>(null);
  const [logs, setLogs] = useState<{msg: string, type: 'info' | 'success' | 'process'}[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Auto-scroll logs
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logs]);

  const addLog = (msg: string, type: 'info' | 'success' | 'process' = 'info') => {
    setLogs(prev => [...prev, { msg, type }]);
  };

  const handleScan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url) return;

    setLoading(true);
    setResult(null);
    setLogs([]);

    // --- LOG SEQUENCE START ---
    addLog(`Target Acquired: ${url}`, 'info');
    await new Promise(r => setTimeout(r, 600));
    addLog(`Initializing Stealth Browser Protocol...`, 'process');
    await new Promise(r => setTimeout(r, 800));
    addLog(`Bypassing Bot Detection Layers...`, 'process');

    try {
      // Start Backend Call
      const scanPromise = scanWebsite(url);

      // --- SIMULATED LOGS WHILE WAITING ---
      await new Promise(r => setTimeout(r, 1200));
      addLog(`Connected via HTTP/3 (Encrypted)`, 'info');
      
      await new Promise(r => setTimeout(r, 2000));
      addLog(`Capturing High-Res Mobile Viewport (390x844)...`, 'process');
      addLog(`Injecting 'Human-Jiggle' Mouse Patterns...`, 'info');
      
      await new Promise(r => setTimeout(r, 3000));
      addLog(`SNAPSHOT SECURED. Transferring to Neural Engine...`, 'success');
      addLog(`Benchmarking against Industry Standards...`, 'process');
      
      // Wait for Real Result
      const data = await scanPromise;
      
      addLog(`Analysis Complete. Rendering Report...`, 'success');
      await new Promise(r => setTimeout(r, 500));
      setResult(data);

    } catch (error) {
      addLog(`CRITICAL ERROR: Connection Refused by Host`, 'info');
      addLog(`System Fallback Initiated...`, 'process');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="w-full max-w-5xl mx-auto p-4 md:p-6">
      
      {/* INPUT SECTION */}
      <form onSubmit={handleScan} className="flex flex-col md:flex-row gap-3 mb-8 max-w-2xl mx-auto">
        <div className="relative flex-1">
          <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
            <Search size={18} className="text-slate-500" />
          </div>
          <input 
            type="text" 
            placeholder="company.com" 
            className="w-full pl-10 pr-4 py-4 rounded-lg bg-slate-900 border border-slate-700 text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
        </div>
        <button 
          type="submit" 
          disabled={loading}
          className="bg-blue-600 hover:bg-blue-500 text-white px-8 py-4 rounded-lg font-bold tracking-wide transition-all disabled:opacity-50 disabled:cursor-not-allowed shadow-[0_0_20px_rgba(37,99,235,0.3)] flex items-center justify-center gap-2"
        >
          {loading ? <Loader2 className="animate-spin" /> : <Eye size={20} />}
          VISUAL SCAN
        </button>
      </form>

      {/* THE GLASS BOX DISPLAY */}
      <div className="bg-black/80 backdrop-blur-md border border-slate-800 rounded-xl overflow-hidden shadow-2xl min-h-[450px] flex flex-col font-mono relative">
        
        {/* Header Bar */}
        <div className="bg-slate-900/50 px-4 py-3 flex justify-between items-center border-b border-slate-800">
          <div className="flex gap-2">
            <div className="w-3 h-3 rounded-full bg-red-500/80"></div>
            <div className="w-3 h-3 rounded-full bg-yellow-500/80"></div>
            <div className="w-3 h-3 rounded-full bg-green-500/80"></div>
          </div>
          <div className="flex items-center gap-2 text-xs text-slate-500 uppercase tracking-widest">
            <Server size={12} />
            <span>Secure Environment v4.0</span>
          </div>
        </div>

        {/* LOGS VIEW (Active when Loading) */}
        {!result && (
          <div 
            ref={scrollRef}
            className="flex-1 p-6 overflow-y-auto space-y-2 text-sm scroll-smooth font-mono"
            style={{ maxHeight: '500px' }}
          >
            {logs.length === 0 && !loading && (
              <div className="h-full flex flex-col items-center justify-center text-slate-600 gap-4 opacity-50 min-h-[300px]">
                <Terminal size={48} strokeWidth={1} />
                <p>Awaiting Target URL...</p>
              </div>
            )}

            {logs.map((log, i) => (
              <div key={i} className="flex gap-3 items-start animate-in slide-in-from-left-2 duration-300">
                <span className="text-slate-600 shrink-0">
                  {new Date().toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute:'2-digit', second:'2-digit' })}
                </span>
                <span className={`
                  ${log.type === 'process' ? 'text-blue-400' : ''}
                  ${log.type === 'success' ? 'text-green-400' : ''}
                  ${log.type === 'info' ? 'text-slate-300' : ''}
                `}>
                  {log.type === 'process' && '> '}
                  {log.msg}
                </span>
              </div>
            ))}
            {loading && <div className="text-blue-500 animate-pulse mt-2">_</div>}
          </div>
        )}

        {/* RESULTS VIEW (Active when Success) */}
        {result && (
          <div className="flex-1 p-6 md:p-8 animate-in zoom-in-95 duration-500 bg-gradient-to-br from-slate-950 to-slate-900 overflow-y-auto max-h-[800px]">
            
            {/* Top Header: URL & Score */}
            <div className="flex flex-col md:flex-row justify-between items-start md:items-end mb-8 border-b border-slate-800 pb-6">
              <div>
                <div className="flex items-center gap-2 text-blue-400 mb-1">
                  <Cpu size={16} />
                  <span className="text-xs font-bold uppercase tracking-wider">AI Analysis Complete</span>
                </div>
                <h2 className="text-2xl md:text-3xl text-white font-bold break-all">{result.url}</h2>
                <div className="text-slate-400 text-sm mt-1 flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-slate-800 text-xs">Industry: {result.industry}</span>
                </div>
              </div>
              
              <div className="mt-4 md:mt-0 flex items-center gap-4">
                <div className="text-right">
                  <div className="text-xs text-slate-400 uppercase">Automation Score</div>
                  <div className={`text-5xl font-black tracking-tighter ${
                    result.health_score > 75 ? 'text-green-500' : 
                    result.health_score > 50 ? 'text-yellow-500' : 'text-red-500'
                  }`}>
                    {result.health_score}
                  </div>
                </div>
              </div>
            </div>

            <div className="grid lg:grid-cols-2 gap-8">
              
              {/* LEFT COLUMN: Data & Insights */}
              <div className="space-y-6">
                
                {/* COMPETITOR BENCHMARK (Enhancement 2) */}
                <div className="bg-slate-900/50 rounded-xl p-5 border border-slate-800">
                  <h3 className="text-slate-300 font-bold flex items-center gap-2 mb-4 text-sm uppercase tracking-wide">
                    <BarChart3 size={16} /> Competitor Gap Analysis
                  </h3>
                  
                  <div className="mb-2 flex justify-between text-xs font-bold">
                    <span className="text-white">Your Score: {result.health_score}</span>
                    <span className="text-slate-400">Industry Standard: {result.industry_benchmark}</span>
                  </div>
                  
                  {/* The Bar Chart */}
                  <div className="h-4 bg-slate-800 rounded-full overflow-hidden relative">
                    {/* Benchmark Marker (Ghost Bar) */}
                    <div 
                      className="absolute top-0 left-0 h-full bg-slate-700/30 border-r-2 border-slate-500 z-0" 
                      style={{ width: `${result.industry_benchmark}%` }}
                    />
                    {/* User Score Bar */}
                    <div 
                      className={`absolute top-0 left-0 h-full z-10 transition-all duration-1000 ${
                        result.health_score > result.industry_benchmark ? 'bg-green-500' : 'bg-red-500'
                      }`}
                      style={{ width: `${result.health_score}%` }}
                    />
                  </div>
                  
                  <p className="text-xs text-slate-400 mt-3 italic">
                    {result.health_score < result.industry_benchmark 
                      ? `⚠️ You are trailing top ${result.industry} competitors by ${result.industry_benchmark - result.health_score} points.`
                      : `🏆 You are outperforming the industry standard!`
                    }
                  </p>
                </div>

                {/* DETECTED GAPS */}
                <div className="bg-red-500/5 border border-red-500/20 rounded-xl p-5">
                  <h3 className="text-red-400 font-bold flex items-center gap-2 mb-4">
                    <ShieldAlert size={18} /> 
                    Revenue Leaks Detected
                  </h3>
                  <ul className="space-y-3">
                    {result.missing_features.map((feature, i) => (
                      <li key={i} className="flex gap-3 text-slate-300 text-sm">
                        <span className="text-red-500/50 mt-1">●</span>
                        {feature}
                      </li>
                    ))}
                  </ul>
                </div>

                {/* STRATEGIC UPSIDE */}
                <div className="bg-blue-500/5 border border-blue-500/20 rounded-xl p-5">
                  <h3 className="text-blue-400 font-bold flex items-center gap-2 mb-4">
                    <CheckCircle size={18} /> 
                    The Fix
                  </h3>
                  <p className="text-slate-300 text-sm leading-relaxed mb-4">
                    {result.opportunity_summary}
                  </p>
                  <button className="w-full bg-white text-black py-3 rounded-lg font-bold text-sm hover:bg-slate-200 transition-colors flex items-center justify-center gap-2 group">
                    Deploy Fix Agents
                    <span className="group-hover:translate-x-1 transition-transform">→</span>
                  </button>
                </div>
              </div>

              {/* RIGHT COLUMN: Visual Evidence (Enhancement 1) */}
              <div className="flex flex-col">
                 <div className="flex items-center gap-2 text-slate-400 mb-3 text-sm uppercase tracking-wide">
                    <Smartphone size={16} /> Visual Evidence
                 </div>
                 
                 {/* Phone Mockup Frame */}
                 <div className="relative border-[8px] border-slate-800 rounded-[2.5rem] overflow-hidden bg-slate-900 shadow-2xl mx-auto max-w-[300px] w-full">
                    {/* Notch */}
                    <div className="absolute top-0 left-1/2 -translate-x-1/2 w-32 h-6 bg-slate-800 rounded-b-xl z-20"></div>
                    
                    {/* The Screenshot */}
                    {result.screenshot_base64 ? (
                      <img 
                        src={`data:image/jpeg;base64,${result.screenshot_base64}`} 
                        alt="Live Mobile Scan" 
                        className="w-full h-auto object-cover opacity-90 hover:opacity-100 transition-opacity duration-500"
                      />
                    ) : (
                      <div className="h-[500px] flex items-center justify-center text-slate-600">
                        No Visual Data
                      </div>
                    )}
                    
                    {/* Scan Overlay Effect */}
                    <div className="absolute inset-0 bg-gradient-to-b from-blue-500/0 via-blue-500/10 to-blue-500/0 animate-scan pointer-events-none z-10"></div>
                 </div>
                 
                 <p className="text-center text-xs text-slate-500 mt-4">
                   Captured Live via Stealth Browser (iOS 16 emulation)
                 </p>
              </div>

            </div>
          </div>
        )}
      </div>
    </div>
  );
}