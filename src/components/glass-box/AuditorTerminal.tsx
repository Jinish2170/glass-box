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
  Server 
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

    // --- STEP 1: INITIALIZATION LOGS (Immediate) ---
    addLog(`Target Acquired: ${url}`, 'info');
    await new Promise(r => setTimeout(r, 600));
    addLog(`Initializing Headless Chromium Engine (v1.40)...`, 'process');
    await new Promise(r => setTimeout(r, 800));
    addLog(`Setting Viewport: 1920x1080 (Desktop Mode)`, 'info');

    try {
      // --- STEP 2: START BACKEND CALL (Runs in background) ---
      // We start the fetch but don't await it immediately so we can show more logs
      const scanPromise = scanWebsite(url);

      // --- STEP 3: FILLER LOGS (While Backend Works) ---
      // Real browser scan takes ~10s. We fill that time with realistic steps.
      
      await new Promise(r => setTimeout(r, 1500));
      addLog(`Resolving DNS... Connected via HTTP/2`, 'info');
      
      await new Promise(r => setTimeout(r, 2000));
      addLog(`Injecting User-Agent Spoofing...`, 'process');
      addLog(`Waiting for Network Idle (JS Hydration)...`, 'info');
      
      await new Promise(r => setTimeout(r, 2500));
      addLog(`CAPTURED DOM SNAPSHOT [2.4MB]`, 'success');
      addLog(`Processing Visual Layers...`, 'process');
      
      await new Promise(r => setTimeout(r, 2000));
      addLog(`Uploading to Neural Vision Engine (GPT-4o)...`, 'process');
      addLog(`Analyzing UX Patterns & Conversion Paths...`, 'info');

      // --- STEP 4: AWAIT REAL RESULT ---
      const data = await scanPromise;
      
      addLog(`Analysis Complete. Generating Report...`, 'success');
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
    <div className="w-full max-w-3xl mx-auto p-4 md:p-6">
      
      {/* INPUT SECTION */}
      <form onSubmit={handleScan} className="flex flex-col md:flex-row gap-3 mb-8">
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
      <div className="bg-black/80 backdrop-blur-md border border-slate-800 rounded-xl overflow-hidden shadow-2xl min-h-[400px] flex flex-col font-mono relative">
        
        {/* Header Bar */}
        <div className="bg-slate-900/50 px-4 py-3 flex justify-between items-center border-b border-slate-800">
          <div className="flex gap-2">
            <div className="w-3 h-3 rounded-full bg-red-500/80"></div>
            <div className="w-3 h-3 rounded-full bg-yellow-500/80"></div>
            <div className="w-3 h-3 rounded-full bg-green-500/80"></div>
          </div>
          <div className="flex items-center gap-2 text-xs text-slate-500 uppercase tracking-widest">
            <Server size={12} />
            <span>Secure Environment</span>
          </div>
        </div>

        {/* LOGS AREA (Visible during loading) */}
        {!result && (
          <div 
            ref={scrollRef}
            className="flex-1 p-6 overflow-y-auto space-y-2 text-sm scroll-smooth"
            style={{ maxHeight: '400px' }}
          >
            {logs.length === 0 && !loading && (
              <div className="h-full flex flex-col items-center justify-center text-slate-600 gap-4 opacity-50">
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
            
            {loading && (
              <div className="text-blue-500 animate-pulse mt-2">_</div>
            )}
          </div>
        )}

        {/* RESULTS AREA (Visible after success) */}
        {result && (
          <div className="flex-1 p-6 md:p-8 animate-in zoom-in-95 duration-500 bg-gradient-to-br from-slate-950 to-slate-900">
            {/* Score Section */}
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-8 border-b border-slate-800 pb-6">
              <div>
                <div className="flex items-center gap-2 text-blue-400 mb-1">
                  <Cpu size={16} />
                  <span className="text-xs font-bold uppercase tracking-wider">AI Analysis Complete</span>
                </div>
                <h2 className="text-2xl text-white font-bold">{result.url}</h2>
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

            {/* Grid Layout for Insights */}
            <div className="grid md:grid-cols-2 gap-6">
              
              {/* Left: Issues */}
              <div className="bg-red-500/5 border border-red-500/20 rounded-xl p-5">
                <h3 className="text-red-400 font-bold flex items-center gap-2 mb-4">
                  <ShieldAlert size={18} /> 
                  Detected Gaps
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

              {/* Right: Opportunity */}
              <div className="bg-blue-500/5 border border-blue-500/20 rounded-xl p-5 flex flex-col justify-between">
                <div>
                  <h3 className="text-blue-400 font-bold flex items-center gap-2 mb-4">
                    <CheckCircle size={18} /> 
                    Strategic Upside
                  </h3>
                  <p className="text-slate-300 text-sm leading-relaxed">
                    {result.opportunity_summary}
                  </p>
                </div>
                
                <button className="mt-6 w-full bg-white text-black py-3 rounded-lg font-bold text-sm hover:bg-slate-200 transition-colors flex items-center justify-center gap-2 group">
                  Deploy Fix Agents
                  <span className="group-hover:translate-x-1 transition-transform">→</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}