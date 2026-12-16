import React, { useEffect, useRef, useState } from 'react';
import AgoraRTC from 'agora-rtc-sdk-ng';
import { Phone, PhoneOff, Mic, MicOff, Users } from 'lucide-react';

AgoraRTC.setLogLevel(3);

function formatCallTime(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function CustomerCallPage({ apiBase = '', room = 'mallquik-dubai-desk' }) {
  const [status, setStatus] = useState('idle'); // idle | connecting | connected | error | ended
  const [errorMsg, setErrorMsg] = useState('');
  const [muted, setMuted] = useState(false);
  const [remoteUsers, setRemoteUsers] = useState([]);
  const [elapsedSec, setElapsedSec] = useState(0);

  const clientRef = useRef(null);
  const localTrackRef = useRef(null);

  useEffect(() => {
    if (status !== 'connected') {
      setElapsedSec(0);
      return;
    }
    const timer = setInterval(() => setElapsedSec((t) => t + 1), 1000);
    return () => clearInterval(timer);
  }, [status]);

  useEffect(() => {
    return () => {
      cleanupCall(false);
    };
  }, []);

  async function cleanupCall(markEnded = true) {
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
    setRemoteUsers([]);
    setMuted(false);
    setStatus(markEnded ? 'ended' : 'idle');
  }

  async function joinVoiceCall() {
    setStatus('connecting');
    setErrorMsg('');

    try {
      const tokenRes = await fetch(`${apiBase}/api/agora/token?channel=${encodeURIComponent(room)}`);
      if (!tokenRes.ok) {
        throw new Error('Could not connect to voice server');
      }
      const { appId, token, uid } = await tokenRes.json();

      const client = AgoraRTC.createClient({ mode: 'rtc', codec: 'vp8' });
      clientRef.current = client;

      client.on('user-published', async (user, mediaType) => {
        await client.subscribe(user, mediaType);
        if (mediaType === 'audio' && user.audioTrack) {
          user.audioTrack.play();
        }
        setRemoteUsers((prev) => (prev.includes(user.uid) ? prev : [...prev, user.uid]));
      });

      client.on('user-unpublished', (user) => {
        setRemoteUsers((prev) => prev.filter((id) => id !== user.uid));
      });

      client.on('user-left', (user) => {
        setRemoteUsers((prev) => prev.filter((id) => id !== user.uid));
      });

      await client.join(appId, room, token, uid);
      const micTrack = await AgoraRTC.createMicrophoneAudioTrack();
      localTrackRef.current = micTrack;
      await client.publish([micTrack]);

      setStatus('connected');
    } catch (err) {
      await cleanupCall(false);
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

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#FAFAFA] p-4 text-[#111111]">
      <div className="w-full max-w-sm border border-[#111111] bg-white shadow-2xl">
        <div className="border-b border-[#E5E5E5] bg-[#111111] px-6 py-5 text-center text-white">
          <div className="font-editorial text-2xl font-bold tracking-[0.16em]">MALLQUIK</div>
          <div className="mt-1 text-[10px] font-semibold tracking-[0.2em] text-neutral-300 uppercase">
            Live Voice Call
          </div>
        </div>

        <div className="p-6 text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full border border-[#E5E5E5] bg-[#FAFAFA]">
            <Phone
              className={`h-7 w-7 ${
                status === 'connected' ? 'animate-pulse text-emerald-600' : 'text-[#111111]'
              }`}
            />
          </div>

          <div className="mt-4 text-xs font-medium text-[#737373]">Channel</div>
          <div className="mt-0.5 font-mono-code text-sm font-bold text-[#111111]">{room}</div>

          {status === 'connected' && (
            <div className="mt-4 border border-emerald-200 bg-emerald-50 py-2.5">
              <div className="font-mono-code text-lg font-bold text-emerald-800">
                {formatCallTime(elapsedSec)}
              </div>
              <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                <Users className="h-3.5 w-3.5" />
                <span>{remoteUsers.length + 1} connected</span>
              </div>
            </div>
          )}

          {status === 'ended' && (
            <div className="mt-4 border border-[#E5E5E5] bg-[#FAFAFA] py-2.5 text-xs font-medium text-[#525252]">
              Call ended.
            </div>
          )}

          {errorMsg && (
            <div className="mt-4 border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800">
              {errorMsg}
            </div>
          )}

          <div className="mt-6 flex gap-2.5">
            {status !== 'connected' ? (
              <button
                onClick={joinVoiceCall}
                disabled={status === 'connecting'}
                className="inline-flex w-full items-center justify-center gap-2 bg-[#111111] px-4 py-3 text-xs font-semibold text-white transition hover:bg-[#2A2A2A] disabled:opacity-60"
              >
                <Phone className="h-4 w-4" />
                <span>{status === 'connecting' ? 'Connecting...' : 'Answer / Join Voice Call'}</span>
              </button>
            ) : (
              <>
                <button
                  onClick={toggleMute}
                  className={`inline-flex flex-1 items-center justify-center gap-1.5 border px-4 py-3 text-xs font-semibold ${
                    muted
                      ? 'border-amber-300 bg-amber-50 text-amber-900'
                      : 'border-[#D4D4D4] bg-white text-[#111111] hover:border-[#111111]'
                  }`}
                >
                  {muted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                  <span>{muted ? 'Unmute' : 'Mute'}</span>
                </button>
                <button
                  onClick={() => cleanupCall(true)}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 bg-rose-600 px-4 py-3 text-xs font-semibold text-white hover:bg-rose-700"
                >
                  <PhoneOff className="h-4 w-4" />
                  <span>End Call</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
