import React, { useEffect, useRef, useState } from 'react';
import AgoraRTC from 'agora-rtc-sdk-ng';
import { Device } from '@twilio/voice-sdk';
import { Phone, PhoneOff, Mic, MicOff, Users, Copy, Check, X, MessageCircle } from 'lucide-react';

AgoraRTC.setLogLevel(3);

function formatCallTime(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function VoipWidget({ apiBase = '' }) {
  const [open, setOpen] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return Boolean(params.get('room'));
  });
  const [mode, setMode] = useState('phone'); // phone (Twilio PSTN) | web (Agora Web VoIP)
  const [calleePhone, setCalleePhone] = useState('+91 ');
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

  const clientRef = useRef(null);
  const localTrackRef = useRef(null);
  const twilioDeviceRef = useRef(null);
  const twilioCallRef = useRef(null);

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
      cleanupCall();
    };
  }, []);

  async function cleanupCall() {
    try {
      if (twilioCallRef.current) {
        twilioCallRef.current.disconnect();
        twilioCallRef.current = null;
      }
      if (twilioDeviceRef.current) {
        twilioDeviceRef.current.destroy();
        twilioDeviceRef.current = null;
      }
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
    setStatus('idle');
  }

  function getInviteUrl() {
    const url = new URL(window.location.origin + window.location.pathname);
    url.searchParams.set('room', channel.trim() || 'mallquik-dubai-desk');
    return url.toString();
  }

  async function startTwilioPhoneCall(e) {
    if (e) e.preventDefault();
    const toNumber = calleePhone.replace(/\s+/g, '');
    if (!/^\+\d{7,15}$/.test(toNumber)) {
      setStatus('error');
      setErrorMsg('Enter a valid phone number with country code (e.g. +917080163263).');
      return;
    }

    setStatus('connecting');
    setErrorMsg('');

    try {
      const res = await fetch(`${apiBase}/api/twilio/token`);
      const data = await res.json();
      if (!res.ok || !data.token) {
        throw new Error(data.error || 'Twilio PSTN calling is not configured yet.');
      }

      const device = new Device(data.token, { logLevel: 1 });
      twilioDeviceRef.current = device;

      const call = await device.connect({ params: { To: toNumber } });
      twilioCallRef.current = call;

      call.on('accept', () => {
        setStatus('connected');
      });
      call.on('disconnect', () => {
        cleanupCall();
      });
      call.on('cancel', () => {
        cleanupCall();
      });
      call.on('error', (err) => {
        setStatus('error');
        setErrorMsg(err?.message || 'Phone call failed');
        cleanupCall();
      });
    } catch (err) {
      await cleanupCall();
      setStatus('error');
      setErrorMsg(err?.message || 'Phone call failed');
    }
  }

  async function startAgoraCall(e) {
    if (e) e.preventDefault();
    const room = channel.trim() || 'mallquik-dubai-desk';
    setStatus('connecting');
    setErrorMsg('');

    try {
      const tokenRes = await fetch(`${apiBase}/api/agora/token?channel=${encodeURIComponent(room)}`);
      if (!tokenRes.ok) {
        throw new Error('Could not get VoIP call token from server');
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
      await cleanupCall();
      setStatus('error');
      setErrorMsg(err?.message || 'Microphone or VoIP connection failed.');
    }
  }

  async function toggleMute() {
    const next = !muted;
    if (twilioCallRef.current) {
      twilioCallRef.current.mute(next);
      setMuted(next);
      return;
    }
    if (localTrackRef.current) {
      await localTrackRef.current.setEnabled(!next);
      setMuted(next);
    }
  }

  function copyRoomLink() {
    navigator.clipboard.writeText(getInviteUrl());
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  function sendWhatsAppInvite() {
    const cleanPhone = calleePhone.replace(/[^0-9]/g, '');
    const inviteLink = getInviteUrl();
    const text = encodeURIComponent(`Join my live MALLQUIK voice call: ${inviteLink}`);
    const waUrl = cleanPhone ? `https://wa.me/${cleanPhone}?text=${text}` : `https://wa.me/?text=${text}`;
    window.open(waUrl, '_blank', 'noreferrer');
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

          {status !== 'connected' && (
            <div className="grid grid-cols-2 border-b border-[#E5E5E5] text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => {
                  setMode('phone');
                  setErrorMsg('');
                }}
                className={`py-2 ${mode === 'phone' ? 'bg-[#FAFAFA] text-[#111111] border-b-2 border-[#111111]' : 'text-[#737373]'}`}
              >
                Call Mobile (SIM)
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('web');
                  setErrorMsg('');
                }}
                className={`py-2 ${mode === 'web' ? 'bg-[#FAFAFA] text-[#111111] border-b-2 border-[#111111]' : 'text-[#737373]'}`}
              >
                Web VoIP (Agora)
              </button>
            </div>
          )}

          <div className="p-4 text-xs">
            {status !== 'connected' ? (
              mode === 'phone' ? (
                <form onSubmit={startTwilioPhoneCall} className="space-y-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[#525252] uppercase">
                      Customer Mobile Number
                    </label>
                    <input
                      type="tel"
                      required
                      value={calleePhone}
                      onChange={(e) => setCalleePhone(e.target.value)}
                      placeholder="+917080163263"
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
                      <span>{status === 'connecting' ? 'Dialing...' : 'Call Number'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={sendWhatsAppInvite}
                      title="Send instant Agora VoIP ring on WhatsApp"
                      className="inline-flex items-center gap-1 border border-emerald-600 bg-emerald-50 px-2.5 py-2 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      <span>WA Ring</span>
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={startAgoraCall} className="space-y-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[#525252] uppercase">
                      Call Room ID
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
                      <span>{status === 'connecting' ? 'Connecting...' : 'Join / Start Call'}</span>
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
              )
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between border border-emerald-200 bg-emerald-50 px-3 py-2">
                  <div>
                    <div className="font-semibold text-emerald-900">
                      Connected • {mode === 'phone' ? calleePhone : channel}
                    </div>
                    <div className="font-mono-code text-[11px] text-emerald-700">
                      {formatCallTime(elapsedSec)}
                    </div>
                  </div>
                  {mode === 'web' && (
                    <div className="inline-flex items-center gap-1 font-mono-code text-[11px] font-semibold text-emerald-900">
                      <Users className="h-3.5 w-3.5" />
                      <span>{remoteUsers.length + 1}</span>
                    </div>
                  )}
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
                    onClick={cleanupCall}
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
