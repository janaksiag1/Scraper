import React, { useEffect, useRef, useState } from 'react';
import { Phone, PhoneCall, PhoneOff, Mic, MicOff, X, PhoneIncoming } from 'lucide-react';

export default function VoipWidget({ apiBase = '' }) {
  const [open, setOpen] = useState(false);
  const [sdkReady, setSdkReady] = useState(false);
  const [status, setStatus] = useState('Initializing...');
  const [callerId, setCallerId] = useState('+918065581695');
  const [phoneInput, setPhoneInput] = useState('+91');
  const [callState, setCallState] = useState('idle'); // idle | ringing | connected | incoming
  const [incomingCaller, setIncomingCaller] = useState('');
  const [muted, setMuted] = useState(false);
  const [callSeconds, setCallSeconds] = useState(0);

  const plivoRef = useRef(null);
  const callStateRef = useRef('idle');

  useEffect(() => {
    callStateRef.current = callState;
    fetch(`${apiBase}/api/plivo/admin-state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        role: 'admin1',
        inCall: callState !== 'idle',
        connected: callState === 'connected',
      }),
    }).catch(() => {});
  }, [apiBase, callState]);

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

    async function initPlivo() {
      try {
        const res = await fetch(`${apiBase}/api/plivo/config`);
        const cfg = await res.json();
        if (!mounted) return;
        if (!cfg.configured) {
          setStatus('Plivo endpoint not configured on server');
          return;
        }
        setCallerId(cfg.callerId || '+918065581695');

        if (!window.Plivo) {
          setStatus('Plivo SDK script not loaded');
          return;
        }

        const sdk = new window.Plivo({
          debug: 'ERROR',
          permOnClick: false,
          enableTracking: true,
          closeProtection: false,
        });

        sdk.client.on('onLogin', () => {
          if (!mounted) return;
          setSdkReady(true);
          setStatus('Dialer Ready');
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

        const resetCall = (msg = 'Dialer Ready') => {
          if (!mounted) return;
          setCallState('idle');
          setMuted(false);
          setIncomingCaller('');
          setStatus(msg);
        };

        sdk.client.on('onCallTerminated', () => resetCall('Dialer Ready'));
        sdk.client.on('onCallRejected', () => resetCall('Call rejected by phone'));
        sdk.client.on('onCallFailed', (cause) => resetCall(`Call ended: ${cause || 'rejected'}`));
        sdk.client.on('onIncomingCallCanceled', () => resetCall('Dialer Ready'));

        sdk.client.on('onIncomingCall', (callerName) => {
          if (!mounted) return;
          setIncomingCaller(String(callerName || 'Unknown Caller'));
          setCallState('incoming');
          setStatus('Incoming Call...');
          setOpen(true);
        });

        plivoRef.current = sdk;
        sdk.client.login(cfg.username, cfg.password);
      } catch (err) {
        if (mounted) setStatus(`Connection error: ${err.message}`);
      }
    }

    initPlivo();

    return () => {
      mounted = false;
      try {
        plivoRef.current?.client?.logout();
      } catch {
        // ignore cleanup errors
      }
    };
  }, [apiBase]);

  // Backup SSE listener: if phone cuts the call and Plivo hits /api/plivo/hangup, reset Admin 1 dialer immediately
  useEffect(() => {
    const evt = new EventSource(`${apiBase}/api/sync-stream`);
    evt.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data);
        if (
          data.plivoCallEnded &&
          (data.targetRole === 'admin1' || data.targetRole === 'all') &&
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
          setStatus('Dialer Ready');
        }
      } catch {
        // ignore
      }
    };
    return () => evt.close();
  }, [apiBase]);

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
    setStatus('Dialer Ready');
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

  function handleAnswerIncoming() {
    plivoRef.current?.client?.answer();
    setCallState('connected');
    setStatus('In Call');
  }

  function handleRejectIncoming() {
    plivoRef.current?.client?.reject();
    setIncomingCaller('');
    setCallState('idle');
    setStatus('Dialer Ready');
  }

  const mm = String(Math.floor(callSeconds / 60)).padStart(2, '0');
  const ss = String(callSeconds % 60).padStart(2, '0');

  return (
    <div className="fixed bottom-5 left-5 z-50">
      {!open ? (
        <button
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-2 border border-[#111111] bg-[#111111] px-4 py-2.5 text-xs font-semibold text-white shadow-xl transition hover:bg-[#2A2A2A]"
        >
          <Phone className="h-3.5 w-3.5 text-emerald-400" />
          <span>Voice Dialer</span>
          <span className={`h-2 w-2 rounded-full ${sdkReady ? 'bg-emerald-400' : 'bg-amber-400'}`} />
        </button>
      ) : (
        <div className="w-80 border border-[#111111] bg-white shadow-2xl">
          <div className="flex items-center justify-between border-b border-[#E5E5E5] bg-[#111111] px-4 py-2.5 text-white">
            <div className="flex items-center gap-2">
              <PhoneCall className="h-3.5 w-3.5 text-emerald-400" />
              <span className="text-xs font-bold tracking-wider uppercase">Plivo Voice Dialer</span>
            </div>
            <button onClick={() => setOpen(false)} className="text-neutral-300 hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="p-4 text-xs">
            <div className="flex items-center justify-between text-[11px] text-[#737373]">
              <span>Caller ID: <strong className="font-mono-code text-[#111111]">{callerId}</strong></span>
              <span className={`font-semibold ${sdkReady ? 'text-emerald-700' : 'text-amber-700'}`}>
                {status}
              </span>
            </div>

            {callState === 'incoming' ? (
              <div className="mt-3 border border-emerald-200 bg-emerald-50 p-3">
                <div className="flex items-center gap-2 font-semibold text-emerald-900">
                  <PhoneIncoming className="h-4 w-4 animate-bounce" />
                  <span>Incoming: {incomingCaller}</span>
                </div>
                <div className="mt-2.5 flex gap-2">
                  <button
                    onClick={handleAnswerIncoming}
                    className="flex-1 bg-emerald-600 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    Answer
                  </button>
                  <button
                    onClick={handleRejectIncoming}
                    className="flex-1 bg-rose-600 py-2 text-xs font-semibold text-white hover:bg-rose-700"
                  >
                    Reject
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleCall} className="mt-3 space-y-2.5">
                <input
                  type="tel"
                  value={phoneInput}
                  onChange={(e) => setPhoneInput(e.target.value)}
                  disabled={callState !== 'idle'}
                  placeholder="+919876543210 or +971..."
                  className="w-full border border-[#D4D4D4] bg-[#FAFAFA] px-3 py-2 font-mono-code text-xs focus:border-[#111111] focus:bg-white focus:outline-none disabled:opacity-60"
                />

                {callState === 'idle' ? (
                  <button
                    type="submit"
                    disabled={!sdkReady || !phoneInput.trim()}
                    className="inline-flex w-full items-center justify-center gap-2 bg-[#111111] py-2 text-xs font-semibold text-white hover:bg-[#2A2A2A] disabled:opacity-50"
                  >
                    <Phone className="h-3.5 w-3.5" />
                    <span>Call Number</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleToggleMute}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 border border-[#D4D4D4] py-2 text-xs font-medium hover:border-[#111111]"
                    >
                      {muted ? <MicOff className="h-3.5 w-3.5 text-rose-600" /> : <Mic className="h-3.5 w-3.5" />}
                      <span>{muted ? 'Unmute' : 'Mute'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleHangup}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 bg-rose-600 py-2 text-xs font-semibold text-white hover:bg-rose-700"
                    >
                      <PhoneOff className="h-3.5 w-3.5" />
                      <span>Hangup {callState === 'connected' ? `(${mm}:${ss})` : ''}</span>
                    </button>
                  </div>
                )}
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
