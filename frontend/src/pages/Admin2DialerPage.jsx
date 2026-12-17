import React, { useEffect, useRef, useState } from 'react';
import {
  Phone,
  PhoneCall,
  PhoneOff,
  PhoneIncoming,
  Mic,
  MicOff,
  ShieldCheck,
  Clock,
  ArrowRight,
  Check,
  ExternalLink,
} from 'lucide-react';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

export default function Admin2DialerPage() {
  const [sdkReady, setSdkReady] = useState(false);
  const [status, setStatus] = useState('Initializing Admin 2 Dialer...');
  const [callerId, setCallerId] = useState('+918065581695');
  const [phoneInput, setPhoneInput] = useState('+91');
  const [callState, setCallState] = useState('idle'); // idle | ringing | connected | incoming
  const [incomingCaller, setIncomingCaller] = useState('');
  const [muted, setMuted] = useState(false);
  const [callSeconds, setCallSeconds] = useState(0);

  // Failover routing settings
  const [timeoutSec, setTimeoutSec] = useState(15);
  const [admin2Phone, setAdmin2Phone] = useState('');
  const [savingConfig, setSavingConfig] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');

  const plivoRef = useRef(null);
  const callStateRef = useRef('idle');

  useEffect(() => {
    callStateRef.current = callState;
  }, [callState]);

  useEffect(() => {
    if (callState !== 'connected') {
      setCallSeconds(0);
      return;
    }
    const timer = setInterval(() => setCallSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [callState]);

  useEffect(() => {
    let mounted = true;

    async function initAdmin2() {
      try {
        const res = await fetch(`${API_BASE}/api/plivo/config?role=admin2`);
        const cfg = await res.json();
        if (!mounted) return;
        setCallerId(cfg.callerId || '+918065581695');
        if (cfg.failoverConfig) {
          setTimeoutSec(cfg.failoverConfig.timeoutSec || 15);
          setAdmin2Phone(cfg.failoverConfig.admin2Phone || '');
        }

        if (!cfg.configured || !window.Plivo) {
          setStatus('Plivo SDK unavailable');
          return;
        }

        const sdk = new window.Plivo({
          debug: 'ERROR',
          permOnClick: false,
          enableTracking: true,
          closeProtection: false,
        });

        const resetCall = (msg = 'Admin 2 Online — Ready for Failover') => {
          if (!mounted) return;
          setCallState('idle');
          setMuted(false);
          setIncomingCaller('');
          setStatus(msg);
        };

        sdk.client.on('onLogin', () => {
          if (!mounted) return;
          setSdkReady(true);
          setStatus('Admin 2 Online — Ready for Failover');
        });

        sdk.client.on('onLoginFailed', (reason) => {
          if (!mounted) return;
          setSdkReady(false);
          setStatus(`Login failed: ${reason || 'check credentials'}`);
        });

        sdk.client.on('onCallRemoteRinging', () => {
          if (!mounted) return;
          setCallState('ringing');
          setStatus('Ringing...');
        });

        sdk.client.on('onCallAnswered', () => {
          if (!mounted) return;
          setCallState('connected');
          setStatus('In Call');
        });

        sdk.client.on('onCallTerminated', () => resetCall('Admin 2 Online — Ready for Failover'));
        sdk.client.on('onCallRejected', () => resetCall('Call rejected'));
        sdk.client.on('onCallFailed', (cause) => resetCall(`Call ended: ${cause || 'rejected'}`));
        sdk.client.on('onIncomingCallCanceled', () => resetCall('Caller hung up'));

        sdk.client.on('onIncomingCall', (callerName) => {
          if (!mounted) return;
          setIncomingCaller(String(callerName || 'Customer Callback'));
          setCallState('incoming');
          setStatus('Failover Incoming Call!');
        });

        plivoRef.current = sdk;
        sdk.client.login(cfg.username, cfg.password);
      } catch (err) {
        if (mounted) setStatus(`Connection error: ${err.message}`);
      }
    }

    initAdmin2();

    return () => {
      mounted = false;
      try {
        plivoRef.current?.client?.logout();
      } catch {
        // ignore
      }
    };
  }, []);

  useEffect(() => {
    const evt = new EventSource(`${API_BASE}/api/sync-stream`);
    evt.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data);
        if (
          data.plivoCallEnded &&
          (data.targetRole === 'admin2' || data.targetRole === 'all') &&
          callStateRef.current !== 'idle'
        ) {
          try {
            plivoRef.current?.client?.hangup();
          } catch {
            // ignore
          }
          setCallState('idle');
          setMuted(false);
          setIncomingCaller('');
          setStatus('Admin 2 Online — Ready for Failover');
        }
      } catch {
        // ignore
      }
    };
    return () => evt.close();
  }, []);

  async function handleSaveFailover(e) {
    e.preventDefault();
    setSavingConfig(true);
    setSavedMsg('');
    try {
      const res = await fetch(`${API_BASE}/api/plivo/failover-config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          timeoutSec: Number(timeoutSec),
          admin2Phone: admin2Phone.trim(),
        }),
      });
      if (res.ok) {
        setSavedMsg('Failover routing saved!');
        setTimeout(() => setSavedMsg(''), 3000);
      }
    } finally {
      setSavingConfig(false);
    }
  }

  function handleCall(e) {
    e.preventDefault();
    const num = phoneInput.trim();
    if (!num || !plivoRef.current || !sdkReady) return;
    setCallState('ringing');
    setStatus(`Calling ${num}...`);
    plivoRef.current.client.call(num);
  }

  function handleHangup() {
    try {
      plivoRef.current?.client?.hangup();
    } catch {
      // ignore
    }
    setCallState('idle');
    setMuted(false);
    setStatus('Admin 2 Online — Ready for Failover');
  }

  function handleToggleMute() {
    if (!plivoRef.current) return;
    if (muted) {
      plivoRef.current.client.unmute();
      setMuted(false);
    } else {
      plivoRef.current.client.mute();
      setMuted(true);
    }
  }

  const mm = String(Math.floor(callSeconds / 60)).padStart(2, '0');
  const ss = String(callSeconds % 60).padStart(2, '0');

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-[#111111]">
      <header className="border-b border-[#E5E5E5] bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center bg-[#111111] text-white">
              <PhoneCall className="h-5 w-5 text-emerald-400" />
            </div>
            <div>
              <h1 className="font-editorial text-2xl font-bold tracking-[0.1em]">ADMIN 2 // BACKUP DESK</h1>
              <p className="text-xs text-[#737373]">
                Automatic Call Failover Console • Number <code className="font-mono-code text-[#111111]">{callerId}</code>
              </p>
            </div>
          </div>

          <a
            href="/"
            className="inline-flex items-center gap-1.5 border border-[#D4D4D4] bg-white px-3 py-2 text-xs font-medium hover:border-[#111111]"
          >
            <span>Admin 1 Main Site</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </header>

      <main className="mx-auto grid max-w-4xl grid-cols-1 gap-6 px-4 py-8 sm:px-6 md:grid-cols-2">
        {/* LEFT CARD: ADMIN 2 LIVE BROWSER DIALER */}
        <section className="border border-[#111111] bg-white p-6 shadow-sm">
          <div className="flex items-center justify-between border-b border-[#E5E5E5] pb-3">
            <div className="flex items-center gap-2">
              <span className={`h-2.5 w-2.5 rounded-full ${sdkReady ? 'bg-emerald-500' : 'bg-amber-500'}`} />
              <span className="text-xs font-bold uppercase tracking-wider">Admin 2 WebRTC Dialer</span>
            </div>
            <span className="font-mono-code text-[11px] text-[#525252]">{status}</span>
          </div>

          {callState === 'incoming' ? (
            <div className="mt-5 border border-emerald-300 bg-emerald-50 p-4">
              <div className="flex items-center gap-2 text-sm font-bold text-emerald-900">
                <PhoneIncoming className="h-5 w-5 animate-bounce" />
                <span>Failover Call from: {incomingCaller}</span>
              </div>
              <p className="mt-1 text-xs text-emerald-800">
                Admin 1 did not answer in time — routed automatically to Admin 2.
              </p>
              <div className="mt-4 flex gap-2.5">
                <button
                  onClick={() => {
                    plivoRef.current?.client?.answer();
                    setCallState('connected');
                    setStatus('In Call');
                  }}
                  className="flex-1 bg-emerald-600 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  Answer Call
                </button>
                <button
                  onClick={() => {
                    plivoRef.current?.client?.reject();
                    setIncomingCaller('');
                    setCallState('idle');
                    setStatus('Admin 2 Online — Ready for Failover');
                  }}
                  className="flex-1 bg-rose-600 py-2.5 text-xs font-semibold text-white hover:bg-rose-700"
                >
                  Reject
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleCall} className="mt-5 space-y-3">
              <label className="block text-xs font-semibold text-[#525252]">
                Dial Outbound Number (Caller ID: {callerId})
              </label>
              <input
                type="tel"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                disabled={callState !== 'idle'}
                placeholder="+919876543210"
                className="w-full border border-[#D4D4D4] bg-[#FAFAFA] px-3 py-2.5 font-mono-code text-sm focus:border-[#111111] focus:bg-white focus:outline-none disabled:opacity-60"
              />

              {callState === 'idle' ? (
                <button
                  type="submit"
                  disabled={!sdkReady || !phoneInput.trim()}
                  className="inline-flex w-full items-center justify-center gap-2 bg-[#111111] py-2.5 text-xs font-semibold text-white hover:bg-[#2A2A2A] disabled:opacity-50"
                >
                  <Phone className="h-4 w-4" />
                  <span>Call Number</span>
                </button>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleToggleMute}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 border border-[#D4D4D4] py-2.5 text-xs font-medium hover:border-[#111111]"
                  >
                    {muted ? <MicOff className="h-4 w-4 text-rose-600" /> : <Mic className="h-4 w-4" />}
                    <span>{muted ? 'Unmute' : 'Mute'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleHangup}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 bg-rose-600 py-2.5 text-xs font-semibold text-white hover:bg-rose-700"
                  >
                    <PhoneOff className="h-4 w-4" />
                    <span>Hangup {callState === 'connected' ? `(${mm}:${ss})` : ''}</span>
                  </button>
                </div>
              )}
            </form>
          )}
        </section>

        {/* RIGHT CARD: AUTOMATIC FAILOVER ROUTING SETTINGS */}
        <section className="border border-[#E5E5E5] bg-white p-6 shadow-sm">
          <div className="flex items-center gap-2 border-b border-[#E5E5E5] pb-3">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            <h2 className="text-xs font-bold uppercase tracking-wider">Automatic Failover Flow</h2>
          </div>

          <div className="mt-4 space-y-2.5 text-xs text-[#525252]">
            <div className="flex items-center gap-2 border border-[#E5E5E5] bg-[#FAFAFA] p-2.5">
              <span className="bg-[#111111] px-2 py-0.5 font-mono-code text-[10px] font-bold text-white">1</span>
              <span>Customer calls <strong>{callerId}</strong> → Rings <strong>Admin 1</strong> first</span>
            </div>
            <div className="flex items-center justify-center text-[#737373]">
              <ArrowRight className="h-4 w-4 rotate-90" />
            </div>
            <div className="flex items-center gap-2 border border-emerald-200 bg-emerald-50 p-2.5 text-emerald-900">
              <span className="bg-emerald-700 px-2 py-0.5 font-mono-code text-[10px] font-bold text-white">2</span>
              <span>
                If Admin 1 doesn&apos;t pick up in <strong>{timeoutSec}s</strong> (or is offline), call{' '}
                <strong>automatically routes to Admin 2</strong>!
              </span>
            </div>
          </div>

          <form onSubmit={handleSaveFailover} className="mt-5 space-y-3 border-t border-[#E5E5E5] pt-4 text-xs">
            <div>
              <label className="mb-1 flex items-center gap-1.5 font-semibold text-[#111111]">
                <Clock className="h-3.5 w-3.5" />
                Ring Admin 1 Timeout (seconds)
              </label>
              <input
                type="number"
                min={5}
                max={45}
                value={timeoutSec}
                onChange={(e) => setTimeoutSec(Number(e.target.value))}
                className="w-full border border-[#D4D4D4] px-3 py-2 font-mono-code text-xs focus:border-[#111111] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block font-semibold text-[#111111]">
                Optional: 2nd Admin Mobile Number (Leave empty to ring this Admin 2 Browser)
              </label>
              <input
                type="tel"
                value={admin2Phone}
                onChange={(e) => setAdmin2Phone(e.target.value)}
                placeholder="+919876543210 (optional)"
                className="w-full border border-[#D4D4D4] px-3 py-2 font-mono-code text-xs focus:border-[#111111] focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-between pt-1">
              <button
                type="submit"
                disabled={savingConfig}
                className="bg-[#111111] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2A2A2A] disabled:opacity-50"
              >
                {savingConfig ? 'Saving...' : 'Save Failover Settings'}
              </button>
              {savedMsg && (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                  <Check className="h-3.5 w-3.5" /> {savedMsg}
                </span>
              )}
            </div>
          </form>
        </section>
      </main>
    </div>
  );
}
