import { FormEvent, useState } from 'react';
import { Lock, ShieldAlert, Terminal } from 'lucide-react';

interface TerminalAuthGateProps {
  onAuthenticated: () => void;
}

const VALID_PASSCODE = 'INDORE2026';

export function TerminalAuthGate({ onAuthenticated }: TerminalAuthGateProps) {
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (passcode.trim() === VALID_PASSCODE) {
      sessionStorage.setItem('sto_soc_auth', 'true');
      sessionStorage.setItem('sto_soc_operator', 'OPS-INDORE-01');
      setError(null);
      onAuthenticated();
    } else {
      setError('[ACCESS DENIED] INVALID PASSCODE — AUTHENTICATION REJECTED');
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#090D16] px-6 py-8 text-slate-100">
      <div className="w-full max-w-xl rounded-lg border border-slate-800 bg-[#0F1623] p-6 sm:p-8">
        {/* Tactical ASCII / Monospace Header */}
        <div className="border-b border-slate-800 pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2 font-mono text-xs font-semibold text-emerald-400">
              <Terminal className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>SECURE SOC GATEWAY</span>
            </div>
            <span className="font-mono text-[11px] text-slate-500">
              TLS 1.3 · NODE-IDR
            </span>
          </div>

          <pre className="mt-3 overflow-x-auto font-mono text-xs leading-snug font-semibold text-slate-100 sm:text-sm">
{`================================================
SAVE THE ORDERS // SUPPLY-CHAIN OPS TERMINAL v2.6
================================================`}
          </pre>
        </div>

        {/* System Status Checks */}
        <div className="mt-4 space-y-1.5 rounded-md border border-slate-800/80 bg-[#090D16] p-3.5 font-mono text-xs">
          <div className="flex items-center gap-2 text-emerald-400">
            <span>[OK]</span>
            <span>INDORE-WH NODE ONLINE · RAU &amp; VIJAY NAGAR SYNCED</span>
          </div>
          <div className="flex items-center gap-2 text-amber-400">
            <span>[ALERT]</span>
            <span>SUPPLIER FEED MONITORED · CENTRAL CABLE SUPPLY</span>
          </div>
          <div className="flex items-center gap-2 text-slate-400">
            <span>[LOCK]</span>
            <span>OPERATOR CREDENTIALS REQUIRED TO MOUNT WORKSPACE</span>
          </div>
        </div>

        {/* Interactive Terminal Password Prompt */}
        <form onSubmit={handleSubmit} className="mt-6">
          <label
            htmlFor="terminal-passcode"
            className="block font-mono text-xs font-medium text-slate-300"
          >
            operator@indore-soc:~$ enter_passcode --auth
          </label>

          <div className="mt-2.5 flex flex-col gap-3 sm:flex-row">
            <div className="relative flex-1">
              <Lock
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500"
                aria-hidden="true"
              />
              <input
                id="terminal-passcode"
                type="password"
                autoFocus
                autoComplete="off"
                value={passcode}
                onChange={(e) => {
                  setPasscode(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="Enter operator passcode..."
                className="w-full rounded-md border border-slate-700 bg-[#090D16] py-2.5 pr-3 pl-9 font-mono text-sm text-slate-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              className="inline-flex items-center justify-center rounded-md border border-emerald-500/60 bg-emerald-600 px-5 py-2.5 font-mono text-xs font-semibold text-white transition-colors hover:bg-emerald-500 cursor-pointer whitespace-nowrap shrink-0"
            >
              [AUTHENTICATE]
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="mt-3 flex items-center gap-2 rounded-md border border-rose-500/40 bg-rose-950/50 px-3 py-2 font-mono text-xs text-rose-300"
            >
              <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-rose-400" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <p className="mt-3 font-mono text-[11px] text-slate-500">
            [DEMO PASSCODE: INDORE2026]
          </p>
        </form>
      </div>
    </div>
  );
}
