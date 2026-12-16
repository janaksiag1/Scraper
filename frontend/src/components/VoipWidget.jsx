import React, { useEffect, useRef, useState } from 'react';
import AgoraRTC from 'agora-rtc-sdk-ng';
import {
  Phone,
  PhoneOff,
  PhoneIncoming,
  Mic,
  MicOff,
  Users,
  Copy,
  Check,
  X,
  MessageCircle,
} from 'lucide-react';

AgoraRTC.setLogLevel(3);

function formatCallTime(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function VoipWidget({ apiBase = '' }) {
  const [open, setOpen] = useState(false);
  const [calleePhone, setCalleePhone] = useState('');
  const [channel, setChannel] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('room') || 'mallquik-dubai-desk';
  });
  const [status, setStatus] = useState('idle'); // idle | connecting | connected | error
  const [errorMsg, setErrorMsg] = useState('');
  const [muted, setMuted] = useState(false);
  const [remoteUsers, setRemoteUsers] = useState([]);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [copied, setCopied] = useState(false);
  const [incomingCall, setIncomingCall] = useState(null); // { room, callerLabel }

  const clientRef = useRef(null);
  const localTrackRef = useRef(null);
  const hadRemotePeerRef = useRef(false);
  const ringIntervalRef = useRef(null);
  const audioCtxRef = useRef(null);

  useEffect(() => {
    if (status !== 'connected') {
      setElapsedSec(0);
      return;
    }
    const timer = setInterval(() => setElapsedSec((t) => t + 1), 1000);
    return () => clearInterval(timer);
  }, [status]);

  // Listen for incoming callbacks over SSE + polling fallback
  useEffect(() => {
    const handleIncomingList = (ringing = []) => {
      if (status === 'connected' || status === 'connecting') return;
      if (ringing.length > 0) {
        setIncomingCall(ringing[0]);
      } else {
        setIncomingCall(null);
      }
    };

    const evt = new EventSource(`${apiBase}/api/call/stream`);
    evt.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data);
        handleIncomingList(data.ringing || []);
      } catch {
        // ignore
      }
    };

    const poll = setInterval(async () => {
      try {
        const res = await fetch(`${apiBase}/api/call/incoming`);
        if (res.ok) {
          const data = await res.json();
          handleIncomingList(data.ringing || []);
        }
      } catch {
        // ignore
      }
    }, 3000);

    return () => {
      evt.close();
      clearInterval(poll);
    };
  }, [apiBase, status]);

  // Audible Web Audio API Ringtone while incomingCall is active
  useEffect(() => {
    function playToneBurst() {
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        if (!audioCtxRef.current) {
          audioCtxRef.current = new AudioCtx();
        }
        const ctx = audioCtxRef.current;
        if (ctx.state === 'suspended') {
          ctx.resume().catch(() => {});
        }
        const now = ctx.currentTime;
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        const gain = ctx.createGain();
        osc1.type = 'sine';
        osc2.type = 'sine';
        osc1.frequency.setValueAtTime(440, now);
        osc2.frequency.setValueAtTime(480, now);
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.75);
        osc1.connect(gain);
        osc2.connect(gain);
        gain.connect(ctx.destination);
        osc1.start(now);
        osc2.start(now);
        osc1.stop(now + 0.75);
        osc2.stop(now + 0.75);
      } catch {
        // ignore autoplay restrictions before user gesture
      }
    }

    if (incomingCall && status === 'idle') {
      playToneBurst();
      ringIntervalRef.current = setInterval(playToneBurst, 2000);
    } else if (ringIntervalRef.current) {
      clearInterval(ringIntervalRef.current);
      ringIntervalRef.current = null;
    }

    return () => {
      if (ringIntervalRef.current) {
        clearInterval(ringIntervalRef.current);
        ringIntervalRef.current = null;
      }
    };
  }, [incomingCall, status]);

  useEffect(() => {
    return () => {
      cleanupCall(false);
    };
  }, []);

  async function cleanupCall(notifyEnd = false, roomOverride = null) {
    const targetRoom = roomOverride || channel.trim() || 'mallquik-dubai-desk';
    if (notifyEnd) {
      fetch(`${apiBase}/api/call/end`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ room: targetRoom, reason: 'Call ended by MALLQUIK Desk' }),
      }).catch(() => {});
    }
    try {
      if (localTrackRef.current) {
        localTrackRef.current.stop();
        localTrackRef.current.close();
        localTrackRef.current = null;
      }
      if (clientRef.current) {
        await clientRef.current.leave();
        clientRef.current.removeAllListeners();
        clientRef.current = null;
      }
    } catch {
      // ignore cleanup errors
    }
    hadRemotePeerRef.current = false;
    setRemoteUsers([]);
    setMuted(false);
    setStatus('idle');
  }

  function getInviteUrl() {
    const url = new URL(window.location.origin + '/call');
    url.searchParams.set('room', channel.trim() || 'mallquik-dubai-desk');
    return url.toString();
  }

  async function joinRoom(targetRoom, isAnswer = false) {
    setChannel(targetRoom);
    setIncomingCall(null);
    setOpen(true);
    setStatus('connecting');
    setErrorMsg('');

    try {
      await fetch(`${apiBase}/api/call/${isAnswer ? 'accept' : 'start'}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ room: targetRoom }),
      }).catch(() => {});

      const tokenRes = await fetch(`${apiBase}/api/agora/token?channel=${encodeURIComponent(targetRoom)}`);
      if (!tokenRes.ok) {
        throw new Error('Could not get VoIP call token from server');
      }
      const { appId, token, uid } = await tokenRes.json();

      const client = AgoraRTC.createClient({ mode: 'rtc', codec: 'vp8' });
      clientRef.current = client;

      client.on('user-published', async (user, mediaType) => {
        await client.subscribe(user, mediaType);
        hadRemotePeerRef.current = true;
        if (mediaType === 'audio' && user.audioTrack) {
          user.audioTrack.play();
        }
        setRemoteUsers((prev) => (prev.includes(user.uid) ? prev : [...prev, user.uid]));
      });

      client.on('user-unpublished', (user) => {
        setRemoteUsers((prev) => prev.filter((id) => id !== user.uid));
      });

      client.on('user-left', (user) => {
        setRemoteUsers((prev) => {
          const next = prev.filter((id) => id !== user.uid);
          if (hadRemotePeerRef.current && next.length === 0) {
            setTimeout(() => cleanupCall(true, targetRoom), 300);
          }
          return next;
        });
      });

      await client.join(appId, targetRoom, token, uid);
      const micTrack = await AgoraRTC.createMicrophoneAudioTrack();
      localTrackRef.current = micTrack;
      await client.publish([micTrack]);

      setStatus('connected');
    } catch (err) {
      await cleanupCall(false, targetRoom);
      setStatus('error');
      setErrorMsg(err?.message || 'Microphone or VoIP connection failed.');
    }
  }

  async function startCall(e) {
    if (e) e.preventDefault();
    const room = channel.trim() || 'mallquik-dubai-desk';
    await joinRoom(room, false);
  }

  async function declineIncoming() {
    if (!incomingCall) return;
    const targetRoom = incomingCall.room;
    setIncomingCall(null);
    await fetch(`${apiBase}/api/call/end`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ room: targetRoom, reason: 'Call Declined' }),
    }).catch(() => {});
  }

  async function toggleMute() {
    if (!localTrackRef.current) return;
    const next = !muted;
    await localTrackRef.current.setEnabled(!next);
    setMuted(next);
  }

  function copyRoomLink() {
    navigator.clipboard.writeText(getInviteUrl());
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  function sendWhatsAppInvite() {
    const cleanPhone = calleePhone.replace(/[^0-9]/g, '');
    const inviteLink = getInviteUrl();
    const text = encodeURIComponent(`Join or call me back on MALLQUIK Voice: ${inviteLink}`);
    const waUrl = cleanPhone ? `https://wa.me/${cleanPhone}?text=${text}` : `https://wa.me/?text=${text}`;
    window.open(waUrl, '_blank', 'noreferrer');
  }

  // Incoming Call Popup Card (always visible even if widget was closed)
  if (incomingCall && status === 'idle') {
    return (
      <div className="fixed bottom-5 right-5 z-50 w-80 overflow-hidden rounded-2xl border border-emerald-500/40 bg-[#111111] p-4 text-white shadow-2xl">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 animate-bounce items-center justify-center rounded-full bg-emerald-500 text-white">
            <PhoneIncoming className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
              Incoming Call Back
            </div>
            <div className="truncate text-sm font-bold">{incomingCall.callerLabel || 'Customer'}</div>
            <div className="truncate font-mono-code text-[10px] text-neutral-400">#{incomingCall.room}</div>
          </div>
        </div>
        <div className="mt-4 flex gap-2.5">
          <button
            onClick={() => joinRoom(incomingCall.room, true)}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-2.5 text-xs font-semibold text-white hover:bg-emerald-400"
          >
            <Phone className="h-3.5 w-3.5" />
            <span>Answer</span>
          </button>
          <button
            onClick={declineIncoming}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-rose-500"
          >
            <PhoneOff className="h-3.5 w-3.5" />
            <span>Decline</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed bottom-5 right-5 z-40">
      {!open ? (
        <button
          onClick={() => setOpen(true)}
          className="flex items-center gap-2.5 border border-[#111111] bg-[#111111] px-4 py-2.5 text-xs font-semibold text-white shadow-2xl transition hover:bg-[#262626]"
        >
          <span
            className={`h-2 w-2 rounded-full ${
              status === 'connected' ? 'animate-ping bg-emerald-400' : 'bg-emerald-400'
            }`}
          />
          <Phone className="h-3.5 w-3.5" />
          <span>{status === 'connected' ? `In Call (${formatCallTime(elapsedSec)})` : 'VoIP Call'}</span>
        </button>
      ) : (
        <div className="w-80 border border-[#111111] bg-white shadow-2xl">
          <div className="flex items-center justify-between border-b border-[#E5E5E5] bg-[#111111] px-4 py-3 text-white">
            <div className="flex items-center gap-2">
              <span
                className={`h-2 w-2 rounded-full ${
                  status === 'connected' ? 'animate-pulse bg-emerald-400' : 'bg-neutral-400'
                }`}
              />
              <span className="text-xs font-bold tracking-wider uppercase">MALLQUIK VoIP</span>
            </div>
            <button onClick={() => setOpen(false)} className="text-neutral-300 hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="p-4 text-xs">
            {status !== 'connected' ? (
              <form onSubmit={startCall} className="space-y-3">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[#525252] uppercase">
                    Customer Phone / WhatsApp
                  </label>
                  <input
                    type="tel"
                    value={calleePhone}
                    onChange={(e) => setCalleePhone(e.target.value)}
                    placeholder="+91 7080163263"
                    className="w-full border border-[#D4D4D4] bg-[#FAFAFA] px-3 py-2 font-mono-code text-xs focus:border-[#111111] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[#525252] uppercase">
                    Agora Call Room
                  </label>
                  <input
                    type="text"
                    value={channel}
                    onChange={(e) => setChannel(e.target.value)}
                    placeholder="mallquik-dubai-desk"
                    className="w-full border border-[#D4D4D4] bg-[#FAFAFA] px-3 py-2 font-mono-code text-xs focus:border-[#111111] focus:outline-none"
                  />
                </div>

                {errorMsg && (
                  <div className="border border-rose-200 bg-rose-50 p-2 text-[11px] text-rose-800">
                    {errorMsg}
                  </div>
                )}

                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={status === 'connecting'}
                    className="inline-flex flex-1 items-center justify-center gap-2 bg-[#111111] px-3 py-2.5 text-xs font-semibold text-white hover:bg-[#2A2A2A] disabled:opacity-60"
                  >
                    <Phone className="h-3.5 w-3.5" />
                    <span>{status === 'connecting' ? 'Connecting...' : 'Start Call'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={sendWhatsAppInvite}
                    title="Send instant Agora VoIP ring on WhatsApp"
                    className="inline-flex items-center gap-1 border border-emerald-600 bg-emerald-50 px-2.5 py-2 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                    <span>Ring</span>
                  </button>
                  <button
                    type="button"
                    onClick={copyRoomLink}
                    title="Copy call room link"
                    className="border border-[#D4D4D4] px-2.5 py-2 text-[#111111] hover:border-[#111111]"
                  >
                    {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between border border-emerald-200 bg-emerald-50 px-3 py-2">
                  <div>
                    <div className="font-semibold text-emerald-900">Connected • {channel}</div>
                    <div className="font-mono-code text-[11px] text-emerald-700">
                      {formatCallTime(elapsedSec)}
                    </div>
                  </div>
                  <div className="inline-flex items-center gap-1 font-mono-code text-[11px] font-semibold text-emerald-900">
                    <Users className="h-3.5 w-3.5" />
                    <span>{remoteUsers.length + 1}</span>
                  </div>
                </div>

                <div className="flex gap-2">
                  <button
                    onClick={toggleMute}
                    className={`inline-flex flex-1 items-center justify-center gap-1.5 border px-3 py-2 text-xs font-semibold ${
                      muted
                        ? 'border-amber-300 bg-amber-50 text-amber-900'
                        : 'border-[#D4D4D4] bg-white text-[#111111] hover:border-[#111111]'
                    }`}
                  >
                    {muted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                    <span>{muted ? 'Unmute' : 'Mute'}</span>
                  </button>
                  <button
                    onClick={sendWhatsAppInvite}
                    title="Send instant Agora VoIP ring on WhatsApp"
                    className="border border-emerald-600 bg-emerald-50 px-3 py-2 text-emerald-800 hover:bg-emerald-100"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={copyRoomLink}
                    title="Copy invite link"
                    className="border border-[#D4D4D4] px-3 py-2 text-[#111111] hover:border-[#111111]"
                  >
                    {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                  <button
                    onClick={() => cleanupCall(true)}
                    className="inline-flex items-center justify-center gap-1.5 bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-700"
                  >
                    <PhoneOff className="h-3.5 w-3.5" />
                    <span>End</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
