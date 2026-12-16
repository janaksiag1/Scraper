import React, { useEffect, useRef, useState } from 'react';
import AgoraRTC from 'agora-rtc-sdk-ng';
import { Phone, PhoneOff, Mic, MicOff, Volume2, VolumeX, ShieldCheck } from 'lucide-react';

AgoraRTC.setLogLevel(3);

function formatCallTime(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function CustomerCallPage({ apiBase = '', room = 'mallquik-dubai-desk' }) {
  const [status, setStatus] = useState('idle'); // idle | ringing | connected | error | ended
  const [endReason, setEndReason] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [muted, setMuted] = useState(false);
  const [speakerOn, setSpeakerOn] = useState(true);
  const [remoteUsers, setRemoteUsers] = useState([]);
  const [elapsedSec, setElapsedSec] = useState(0);

  const clientRef = useRef(null);
  const localTrackRef = useRef(null);
  const remoteAudioTracksRef = useRef(new Map());
  const hadRemotePeerRef = useRef(false);
  const callStartedAtRef = useRef(0);

  useEffect(() => {
    if (status !== 'connected') {
      setElapsedSec(0);
      return;
    }
    const timer = setInterval(() => setElapsedSec((t) => t + 1), 1000);
    return () => clearInterval(timer);
  }, [status]);

  // Poll backend call status so if creator declines or cuts the call, customer side ends immediately
  useEffect(() => {
    if (status !== 'ringing' && status !== 'connected') return;
    const poller = setInterval(async () => {
      try {
        const res = await fetch(`${apiBase}/api/call/status?room=${encodeURIComponent(room)}`);
        if (res.ok) {
          const data = await res.json();
          // Ignore stale ended state within first 1.5s of initiating a fresh callback
          if (data.ended && Date.now() - callStartedAtRef.current > 1500) {
            cleanupCall(true, data.reason || 'Call ended by MALLQUIK Desk', false);
          }
        }
      } catch {
        // ignore network hiccups
      }
    }, 2000);
    return () => clearInterval(poller);
  }, [status, apiBase, room]);

  useEffect(() => {
    return () => {
      cleanupCall(false, '', false);
    };
  }, []);

  async function cleanupCall(markEnded = true, reason = 'Call Ended', notifyServer = false) {
    if (notifyServer) {
      fetch(`${apiBase}/api/call/end`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ room, reason }),
      }).catch(() => {});
    }

    try {
      if (localTrackRef.current) {
        localTrackRef.current.stop();
        localTrackRef.current.close();
        localTrackRef.current = null;
      }
      remoteAudioTracksRef.current.clear();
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
    setSpeakerOn(true);
    if (markEnded) {
      setEndReason(reason);
      setStatus('ended');
    } else {
      setStatus('idle');
    }
  }

  async function joinOrRingCall() {
    callStartedAtRef.current = Date.now();
    setStatus('ringing');
    setErrorMsg('');
    setEndReason('');

    try {
      // Ring the creator's dashboard immediately
      await fetch(`${apiBase}/api/call/ring`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ room, callerLabel: 'Customer Callback' }),
      }).catch(() => {});

      const tokenRes = await fetch(`${apiBase}/api/agora/token?channel=${encodeURIComponent(room)}`);
      if (!tokenRes.ok) {
        throw new Error('Could not connect to voice server');
      }
      const { appId, token, uid } = await tokenRes.json();

      const client = AgoraRTC.createClient({ mode: 'rtc', codec: 'vp8' });
      clientRef.current = client;

      client.on('user-published', async (user, mediaType) => {
        await client.subscribe(user, mediaType);
        hadRemotePeerRef.current = true;
        setStatus('connected');
        if (mediaType === 'audio' && user.audioTrack) {
          remoteAudioTracksRef.current.set(user.uid, user.audioTrack);
          user.audioTrack.setVolume(speakerOn ? 100 : 0);
          user.audioTrack.play();
        }
        setRemoteUsers((prev) => (prev.includes(user.uid) ? prev : [...prev, user.uid]));
      });

      client.on('user-unpublished', (user) => {
        remoteAudioTracksRef.current.delete(user.uid);
        setRemoteUsers((prev) => prev.filter((id) => id !== user.uid));
      });

      client.on('user-left', (user) => {
        remoteAudioTracksRef.current.delete(user.uid);
        setRemoteUsers((prev) => {
          const next = prev.filter((id) => id !== user.uid);
          if (hadRemotePeerRef.current && next.length === 0) {
            setTimeout(() => cleanupCall(true, 'Call ended by MALLQUIK Desk', false), 300);
          }
          return next;
        });
      });

      await client.join(appId, room, token, uid);
      const micTrack = await AgoraRTC.createMicrophoneAudioTrack();
      localTrackRef.current = micTrack;
      await client.publish([micTrack]);

      // If host is already in the room, transition to connected right away
      if (client.remoteUsers && client.remoteUsers.length > 0) {
        hadRemotePeerRef.current = true;
        setStatus('connected');
      }
    } catch (err) {
      await cleanupCall(false, '', true);
      setStatus('error');
      setErrorMsg(err?.message || 'Microphone access or connection failed.');
    }
  }

  async function toggleMute() {
    if (!localTrackRef.current) return;
    const next = !muted;
    await localTrackRef.current.setEnabled(!next);
    setMuted(next);
  }

  function toggleSpeaker() {
    const next = !speakerOn;
    setSpeakerOn(next);
    for (const track of remoteAudioTracksRef.current.values()) {
      track.setVolume(next ? 100 : 0);
    }
  }

  const isInCallFlow = status === 'ringing' || status === 'connected';

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#09090B] p-4 text-white">
      <div className="flex min-h-[540px] w-full max-w-sm flex-col justify-between rounded-3xl border border-white/10 bg-gradient-to-b from-[#16161A] to-[#0C0C0E] p-7 shadow-2xl">
        {/* Top Encrypted Badge */}
        <div className="flex items-center justify-between text-[11px] text-neutral-400">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            <span>HD Encrypted Voice</span>
          </span>
          <span className="font-mono-code text-[10px] text-neutral-500">#{room}</span>
        </div>

        {/* Center Caller Avatar & Status */}
        <div className="my-8 flex flex-col items-center text-center">
          <div className="relative flex h-28 w-28 items-center justify-center">
            {(status === 'idle' || status === 'ringing' || status === 'connected') && (
              <span
                className={`absolute inset-0 rounded-full border ${
                  status === 'connected'
                    ? 'animate-ping border-emerald-500/30'
                    : status === 'ringing'
                    ? 'animate-ping border-amber-400/40'
                    : 'animate-pulse border-white/20'
                }`}
              />
            )}
            <div className="flex h-24 w-24 items-center justify-center rounded-full border border-white/15 bg-[#1F1F25] shadow-inner">
              <span className="font-editorial text-3xl font-bold tracking-widest text-white">M</span>
            </div>
          </div>

          <h1 className="mt-5 font-editorial text-2xl font-bold tracking-[0.14em] text-white">
            MALLQUIK DESK
          </h1>

          <div className="mt-2 text-xs font-medium">
            {status === 'idle' && <span className="text-neutral-300">Tap below to call MALLQUIK Desk</span>}
            {status === 'ringing' && <span className="text-amber-400">Ringing MALLQUIK Desk...</span>}
            {status === 'connected' && (
              <div className="flex flex-col items-center gap-1">
                <span className="font-mono-code text-base font-semibold text-emerald-400">
                  {formatCallTime(elapsedSec)}
                </span>
                <span className="text-[11px] text-neutral-400">Connected • HD Voice</span>
              </div>
            )}
            {status === 'ended' && (
              <span className="text-rose-400">{endReason || 'Call Ended'}</span>
            )}
          </div>

          {errorMsg && (
            <div className="mt-4 w-full rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-300">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Bottom Phone-Style Controls */}
        <div className="pb-2">
          {!isInCallFlow ? (
            <div className="flex flex-col items-center gap-2">
              <button
                onClick={joinOrRingCall}
                className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500 text-white shadow-lg shadow-emerald-500/30 transition hover:scale-105 hover:bg-emerald-400"
                title="Call MALLQUIK Desk"
              >
                <Phone className="h-7 w-7" />
              </button>
              <span className="text-[11px] text-neutral-400">
                {status === 'ended' ? 'Call Again' : 'Call Now'}
              </span>
            </div>
          ) : (
            <div className="flex items-center justify-around">
              <button onClick={toggleMute} className="flex flex-col items-center gap-1.5">
                <span
                  className={`flex h-14 w-14 items-center justify-center rounded-full border transition ${
                    muted
                      ? 'border-white bg-white text-[#111111]'
                      : 'border-white/15 bg-white/10 text-white hover:bg-white/20'
                  }`}
                >
                  {muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
                </span>
                <span className="text-[11px] text-neutral-300">{muted ? 'Unmute' : 'Mute'}</span>
              </button>

              <button
                onClick={() => cleanupCall(true, 'Call Ended', true)}
                className="flex flex-col items-center gap-1.5"
              >
                <span className="flex h-16 w-16 items-center justify-center rounded-full bg-rose-600 text-white shadow-lg shadow-rose-600/35 transition hover:scale-105 hover:bg-rose-500">
                  <PhoneOff className="h-6 w-6" />
                </span>
                <span className="text-[11px] text-rose-300">End</span>
              </button>

              <button onClick={toggleSpeaker} className="flex flex-col items-center gap-1.5">
                <span
                  className={`flex h-14 w-14 items-center justify-center rounded-full border transition ${
                    !speakerOn
                      ? 'border-amber-400 bg-amber-400/20 text-amber-300'
                      : 'border-white/15 bg-white/10 text-white hover:bg-white/20'
                  }`}
                >
                  {speakerOn ? <Volume2 className="h-5 w-5" /> : <VolumeX className="h-5 w-5" />}
                </span>
                <span className="text-[11px] text-neutral-300">{speakerOn ? 'Speaker' : 'Muted Spk'}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
