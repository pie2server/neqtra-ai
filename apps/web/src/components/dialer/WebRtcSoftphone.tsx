import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Invitation,
  Inviter,
  Registerer,
  RegistererState,
  Session,
  SessionState,
  UserAgent,
  type SessionDescriptionHandler,
} from 'sip.js';
import {
  ChevronDown,
  ChevronUp,
  Delete,
  Mic,
  MicOff,
  Pause,
  Phone,
  PhoneForwarded,
  PhoneIncoming,
  PhoneOff,
  Play,
  Volume2,
} from 'lucide-react';
import { api } from '../../lib/api';
import { Card } from '../ui/Primitives';
import { Button } from '../ui/Button';

export interface SipCredentialsDTO {
  wsServer: string;
  sipDomain: string;
  sipUri: string;
  authorizationUsername: string;
  authorizationPassword: string;
  displayName: string;
  iceServers: RTCIceServer[];
  localTestTargets: Array<{ label: string; target: string; description: string }>;
}

type RegistrationStatus = 'disconnected' | 'connecting' | 'registered' | 'error';
type CallStatus = 'idle' | 'ringing_in' | 'calling' | 'connected' | 'on_hold';

const DTMF_KEYS: Array<{ digit: string; sub: string }> = [
  { digit: '1', sub: '' },
  { digit: '2', sub: 'ABC' },
  { digit: '3', sub: 'DEF' },
  { digit: '4', sub: 'GHI' },
  { digit: '5', sub: 'JKL' },
  { digit: '6', sub: 'MNO' },
  { digit: '7', sub: 'PQRS' },
  { digit: '8', sub: 'TUV' },
  { digit: '9', sub: 'WXYZ' },
  { digit: '*', sub: '' },
  { digit: '0', sub: '+' },
  { digit: '#', sub: '' },
];

function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function WebRtcSoftphone({ defaultExpanded = true }: { defaultExpanded?: boolean }) {
  const queryClient = useQueryClient();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [extension, setExtension] = useState<'1001' | '1002'>('1001');
  const [regStatus, setRegStatus] = useState<RegistrationStatus>('disconnected');
  const [regError, setRegError] = useState<string | null>(null);
  const [creds, setCreds] = useState<SipCredentialsDTO | null>(null);

  const [dialTarget, setDialTarget] = useState('*43');
  const [transferTarget, setTransferTarget] = useState('');
  const [showTransfer, setShowTransfer] = useState(false);

  const [callStatus, setCallStatus] = useState<CallStatus>('idle');
  const [remoteLabel, setRemoteLabel] = useState<string>('');
  const [muted, setMuted] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  const [micPermission, setMicPermission] = useState<'unknown' | 'granted' | 'denied'>('unknown');
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedInputId, setSelectedInputId] = useState('');
  const [selectedOutputId, setSelectedOutputId] = useState('');

  const uaRef = useRef<UserAgent | null>(null);
  const registererRef = useRef<Registerer | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const incomingRef = useRef<Invitation | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeCallRecordIdRef = useRef<string | null>(null);
  const callAnsweredAtRef = useRef<number | null>(null);
  const callFailureReasonRef = useRef<string | null>(null);
  const intentionalDisconnectRef = useRef(false);
  const reconnectAttemptsRef = useRef(0);
  const reconnectTimerRef = useRef<number | null>(null);

  // Live call duration timer
  useEffect(() => {
    if (callStatus !== 'connected' && callStatus !== 'on_hold') {
      setElapsedSec(0);
      return;
    }
    const id = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [callStatus]);

  // Subtle Web Audio API ringtone while an incoming call is ringing
  useEffect(() => {
    if (callStatus !== 'ringing_in') return;
    let ctx: AudioContext | null = null;
    const playTone = () => {
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!ctx) ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(440, ctx.currentTime);
        gain.gain.setValueAtTime(0.08, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.45);
      } catch {
        // browser autoplay policy may block audio before user gesture
      }
    };
    playTone();
    const id = window.setInterval(playTone, 1800);
    return () => {
      window.clearInterval(id);
      if (ctx) void ctx.close().catch(() => {});
    };
  }, [callStatus]);

  // Standard dual-tone outbound ringback (440 Hz + 480 Hz) while dialing/ringing
  useEffect(() => {
    if (callStatus !== 'calling') return;
    let ctx: AudioContext | null = null;
    const playRingback = () => {
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!ctx) ctx = new AudioCtx();
        if (ctx.state === 'suspended') void ctx.resume();
        const now = ctx.currentTime;
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        const gain = ctx.createGain();
        osc1.type = 'sine';
        osc2.type = 'sine';
        osc1.frequency.setValueAtTime(440, now);
        osc2.frequency.setValueAtTime(480, now);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.06, now + 0.04);
        gain.gain.setValueAtTime(0.06, now + 1.35);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 1.45);
        osc1.connect(gain);
        osc2.connect(gain);
        gain.connect(ctx.destination);
        osc1.start(now);
        osc2.start(now);
        osc1.stop(now + 1.46);
        osc2.stop(now + 1.46);
      } catch {
        // ignore audio context errors
      }
    };
    const startTimer = window.setTimeout(playRingback, 250);
    const id = window.setInterval(playRingback, 3600);
    return () => {
      window.clearTimeout(startTimer);
      window.clearInterval(id);
      if (ctx) void ctx.close().catch(() => {});
    };
  }, [callStatus]);

  const refreshAudioDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices.filter((d) => d.kind === 'audioinput');
      const outputs = devices.filter((d) => d.kind === 'audiooutput');
      setAudioInputs(inputs);
      setAudioOutputs(outputs);
      if (!selectedInputId && inputs[0]?.deviceId) setSelectedInputId(inputs[0].deviceId);
      if (!selectedOutputId && outputs[0]?.deviceId) setSelectedOutputId(outputs[0].deviceId);
    } catch {
      // ignore enumeration errors on restricted contexts
    }
  }, [selectedInputId, selectedOutputId]);

  const requestMicrophone = useCallback(async (): Promise<boolean> => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setMicPermission('denied');
      setRegError(
        'Microphone requires HTTPS on mobile/LAN (browsers block audio on plain http:// IP addresses). Open via HTTPS or test on desktop http://localhost:5173.'
      );
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      setMicPermission('granted');
      await refreshAudioDevices();
      return true;
    } catch {
      setMicPermission('denied');
      setRegError('Microphone permission denied. Allow microphone access in browser settings.');
      return false;
    }
  }, [refreshAudioDevices]);

  const attachRemoteMedia = useCallback(
    (session: Session) => {
      const sdh = session.sessionDescriptionHandler as
        | (SessionDescriptionHandler & { peerConnection?: RTCPeerConnection })
        | undefined;
      const pc = sdh?.peerConnection;
      if (!pc || !remoteAudioRef.current) return;

      const remoteStream = new MediaStream();
      pc.getReceivers().forEach((receiver) => {
        if (receiver.track) remoteStream.addTrack(receiver.track);
      });
      remoteAudioRef.current.srcObject = remoteStream;
      if (
        selectedOutputId &&
        'setSinkId' in remoteAudioRef.current &&
        typeof (remoteAudioRef.current as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }).setSinkId === 'function'
      ) {
        (remoteAudioRef.current as HTMLAudioElement & { setSinkId: (id: string) => Promise<void> })
          .setSinkId(selectedOutputId)
          .catch(() => {});
      }
      remoteAudioRef.current.play().catch(() => {});
    },
    [selectedOutputId]
  );

  const finalizeCallRecord = useCallback(
    (status: 'COMPLETED' | 'FAILED' | 'CANCELLED' | 'BUSY' | 'NO_ANSWER') => {
      const recordId = activeCallRecordIdRef.current;
      if (!recordId) return;
      activeCallRecordIdRef.current = null;
      const answeredAt = callAnsweredAtRef.current;
      const durationSec = answeredAt ? Math.max(1, Math.round((Date.now() - answeredAt) / 1000)) : 0;
      const failureReason = callFailureReasonRef.current ?? undefined;
      callAnsweredAtRef.current = null;
      callFailureReasonRef.current = null;

      void api
        .patch(`/dialer/calls/${recordId}/webrtc-complete`, {
          status,
          durationSec,
          answered: Boolean(answeredAt),
          failureReason,
        })
        .then(() => {
          void queryClient.invalidateQueries({ queryKey: ['dialer-calls'] });
        })
        .catch(() => {});
    },
    [queryClient]
  );

  const wireSessionLifecycle = useCallback(
    (session: Session, label: string) => {
      sessionRef.current = session;
      setRemoteLabel(label);
      session.stateChange.addListener((state) => {
        if (state === SessionState.Established) {
          callAnsweredAtRef.current = Date.now();
          setCallStatus('connected');
          setMuted(false);
          attachRemoteMedia(session);
        } else if (state === SessionState.Terminated) {
          const wasAnswered = Boolean(callAnsweredAtRef.current);
          const hasFailure = Boolean(callFailureReasonRef.current);
          finalizeCallRecord(hasFailure ? 'FAILED' : wasAnswered ? 'COMPLETED' : 'CANCELLED');
          sessionRef.current = null;
          incomingRef.current = null;
          setCallStatus('idle');
          setMuted(false);
          setShowTransfer(false);
          if (remoteAudioRef.current) {
            remoteAudioRef.current.srcObject = null;
          }
        }
      });
    },
    [attachRemoteMedia, finalizeCallRecord]
  );

  const disconnectSip = useCallback(async () => {
    intentionalDisconnectRef.current = true;
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    reconnectAttemptsRef.current = 0;
    try {
      await registererRef.current?.unregister();
    } catch {
      // ignore unregister errors during disconnect
    }
    try {
      await uaRef.current?.stop();
    } catch {
      // ignore stop errors
    }
    registererRef.current = null;
    uaRef.current = null;
    sessionRef.current = null;
    incomingRef.current = null;
    setRegStatus('disconnected');
    setCallStatus('idle');
  }, []);

  useEffect(() => {
    return () => {
      void disconnectSip();
    };
  }, [disconnectSip]);

  const connectSip = async () => {
    setRegError(null);
    const hasMic = micPermission === 'granted' ? true : await requestMicrophone();
    if (!hasMic) return;

    await disconnectSip();
    intentionalDisconnectRef.current = false;
    setRegStatus('connecting');

    try {
      const nextCreds = await api.get<SipCredentialsDTO>(
        `/dialer/sip-credentials?extension=${extension}`
      );
      setCreds(nextCreds);

      const uri = UserAgent.makeURI(nextCreds.sipUri);
      if (!uri) throw new Error(`Invalid SIP URI: ${nextCreds.sipUri}`);

      const ua = new UserAgent({
        uri,
        displayName: nextCreds.displayName,
        authorizationUsername: nextCreds.authorizationUsername,
        authorizationPassword: nextCreds.authorizationPassword,
        transportOptions: {
          server: nextCreds.wsServer,
          connectionTimeout: 8,
        },
        sessionDescriptionHandlerFactoryOptions: {
          peerConnectionConfiguration: {
            iceServers: nextCreds.iceServers,
          },
          constraints: {
            audio: selectedInputId ? { deviceId: { exact: selectedInputId } } : true,
            video: false,
          },
        },
        delegate: {
          onInvite: (invitation: Invitation) => {
            incomingRef.current = invitation;
            const caller =
              invitation.remoteIdentity.displayName ||
              invitation.remoteIdentity.uri.user ||
              'Incoming Call';
            setCallStatus('ringing_in');
            setExpanded(true);
            void invitation.progress().catch(() => {});
            void api
              .post<{ id: string }>('/dialer/calls/webrtc-log', {
                direction: 'INBOUND',
                fromNumber: invitation.remoteIdentity.uri.user || caller,
                toNumber: extension,
                extension,
              })
              .then((rec) => {
                activeCallRecordIdRef.current = rec.id;
              })
              .catch(() => {});
            wireSessionLifecycle(invitation, caller);
          },
        },
      });

      ua.transport.onDisconnect = (err) => {
        if (intentionalDisconnectRef.current) return;
        setRegStatus('error');
        setRegError(
          err
            ? `SIP WebSocket disconnected: ${err.message}`
            : 'SIP WebSocket disconnected. Attempting to reconnect…'
        );
        if (reconnectAttemptsRef.current < 3) {
          reconnectAttemptsRef.current += 1;
          const delayMs = reconnectAttemptsRef.current * 2000;
          reconnectTimerRef.current = window.setTimeout(() => {
            if (intentionalDisconnectRef.current || !uaRef.current) return;
            setRegStatus('connecting');
            void uaRef.current
              .reconnect()
              .then(() => registererRef.current?.register())
              .catch((reErr) => {
                setRegStatus('error');
                setRegError(
                  reErr instanceof Error ? `Reconnect failed: ${reErr.message}` : 'Reconnect failed'
                );
              });
          }, delayMs);
        }
      };

      const registerer = new Registerer(ua, { expires: 300 });
      registerer.stateChange.addListener((state) => {
        if (state === RegistererState.Registered) {
          reconnectAttemptsRef.current = 0;
          setRegStatus('registered');
          setRegError(null);
        } else if (state === RegistererState.Unregistered && !intentionalDisconnectRef.current) {
          setRegStatus('disconnected');
        }
      });

      uaRef.current = ua;
      registererRef.current = registerer;

      await ua.start();
      await registerer.register({
        requestDelegate: {
          onReject: (response) => {
            const code = response.message.statusCode;
            const reason = response.message.reasonPhrase || 'Registration rejected';
            setRegStatus('error');
            setRegError(`SIP registration failed (${code} ${reason}).`);
          },
        },
      });
    } catch (err) {
      setRegStatus('error');
      setRegError(
        err instanceof Error
          ? err.message
          : 'Could not register SIP softphone. Ensure Asterisk Docker container is running.'
      );
    }
  };

  const startCall = async (targetOverride?: string) => {
    const rawTarget = (targetOverride ?? dialTarget).trim();
    if (!rawTarget || !uaRef.current || !creds) return;

    const cleanTarget = rawTarget.includes('@')
      ? rawTarget
      : `sip:${rawTarget}@${creds.sipDomain}`;
    const targetUri = UserAgent.makeURI(cleanTarget);
    if (!targetUri) {
      setRegError(`Invalid dial target: ${rawTarget}`);
      return;
    }

    setRegError(null);
    callFailureReasonRef.current = null;
    setCallStatus('calling');
    void api
      .post<{ id: string }>('/dialer/calls/webrtc-log', {
        direction: 'OUTBOUND',
        fromNumber: extension,
        toNumber: rawTarget,
        extension,
      })
      .then((rec) => {
        activeCallRecordIdRef.current = rec.id;
      })
      .catch(() => {});

    const inviter = new Inviter(uaRef.current, targetUri);
    wireSessionLifecycle(inviter, rawTarget);
    try {
      await inviter.invite({
        requestDelegate: {
          onProgress: (response) => {
            if (response.message.statusCode === 183) {
              attachRemoteMedia(inviter);
            }
          },
          onReject: (response) => {
            const code = response.message.statusCode;
            const reason = response.message.reasonPhrase || 'Call rejected';
            callFailureReasonRef.current = `SIP ${code} ${reason}`;
            setRegError(`Call failed (${code} ${reason}).`);
          },
        },
      });
    } catch (err) {
      callFailureReasonRef.current = err instanceof Error ? err.message : 'Call origination failed';
      finalizeCallRecord('FAILED');
      setCallStatus('idle');
      setRegError(callFailureReasonRef.current);
    }
  };

  const answerIncoming = async () => {
    if (!incomingRef.current) return;
    try {
      await incomingRef.current.accept();
    } catch (err) {
      setRegError(err instanceof Error ? err.message : 'Unable to answer call');
    }
  };

  const hangupCall = async () => {
    const session = sessionRef.current;
    if (!session) return;
    try {
      if (session.state === SessionState.Established) {
        await session.bye();
      } else if (session instanceof Inviter) {
        await session.cancel();
      } else if (session instanceof Invitation) {
        await session.reject();
      }
    } catch {
      // force reset if remote already terminated
      setCallStatus('idle');
    }
  };

  const toggleMute = () => {
    const session = sessionRef.current;
    const sdh = session?.sessionDescriptionHandler as
      | (SessionDescriptionHandler & { peerConnection?: RTCPeerConnection })
      | undefined;
    const pc = sdh?.peerConnection;
    if (!pc) return;
    const nextMuted = !muted;
    pc.getSenders().forEach((sender) => {
      if (sender.track && sender.track.kind === 'audio') {
        sender.track.enabled = !nextMuted;
      }
    });
    setMuted(nextMuted);
  };

  const toggleHold = () => {
    const session = sessionRef.current;
    const sdh = session?.sessionDescriptionHandler as
      | (SessionDescriptionHandler & { peerConnection?: RTCPeerConnection })
      | undefined;
    const pc = sdh?.peerConnection;
    if (!pc) return;
    const nextHold = callStatus !== 'on_hold';
    pc.getSenders().forEach((s) => {
      if (s.track?.kind === 'audio') s.track.enabled = !nextHold && !muted;
    });
    if (remoteAudioRef.current) {
      remoteAudioRef.current.muted = nextHold;
    }
    setCallStatus(nextHold ? 'on_hold' : 'connected');
  };

  const sendDtmf = (digit: string) => {
    setDialTarget((prev) => prev + digit);
    const session = sessionRef.current;
    if (session && session.state === SessionState.Established) {
      session.sessionDescriptionHandler?.sendDtmf(digit);
    }
  };

  const executeTransfer = async () => {
    const session = sessionRef.current;
    if (!session || !creds || !transferTarget.trim()) return;
    const targetUri = UserAgent.makeURI(
      transferTarget.includes('@')
        ? transferTarget
        : `sip:${transferTarget.trim()}@${creds.sipDomain}`
    );
    if (!targetUri) return;
    try {
      await session.refer(targetUri);
      setShowTransfer(false);
      setTransferTarget('');
    } catch (err) {
      setRegError(err instanceof Error ? err.message : 'Transfer failed');
    }
  };

  return (
    <Card className="rounded-2xl border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {/* Ultra-Clean Single-Row Softphone Strip */}
      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={`h-2.5 w-2.5 rounded-full shrink-0 ${
              regStatus === 'registered'
                ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.6)]'
                : regStatus === 'connecting'
                  ? 'bg-amber-400 animate-pulse'
                  : regStatus === 'error'
                    ? 'bg-rose-500'
                    : 'bg-slate-300'
            }`}
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-[#111827] truncate">Softphone</span>
              <span className="text-[11px] text-[#6B7280] capitalize">
                · {regStatus === 'registered' ? `Ready (${extension})` : regStatus}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 w-full sm:w-auto justify-between sm:justify-end shrink-0">
          <select
            aria-label="Local SIP Extension"
            value={extension}
            disabled={regStatus === 'registered' || regStatus === 'connecting'}
            onChange={(e) => setExtension(e.target.value as '1001' | '1002')}
            className="h-8 px-3 rounded-full border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-white/90 text-xs font-mono font-semibold text-[var(--cb-text,#14202a)]"
          >
            <option value="1001">1001</option>
            <option value="1002">1002</option>
          </select>

          {regStatus === 'registered' ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void disconnectSip()}
              className="h-8 px-2.5 text-[11px] whitespace-nowrap rounded-lg"
            >
              Disconnect
            </Button>
          ) : (
            <Button
              size="sm"
              loading={regStatus === 'connecting'}
              onClick={() => void connectSip()}
              className="h-8 px-3 text-[11px] whitespace-nowrap rounded-lg bg-[#059669] hover:bg-[#047857] text-white border-0"
            >
              Connect
            </Button>
          )}

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className={`inline-flex items-center gap-1 h-8 px-3 rounded-full border text-xs font-semibold transition-colors ${
              expanded
                ? 'border-transparent bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)]'
                : 'border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-white/90 text-[var(--cb-text,#14202a)] hover:bg-white'
            }`}
          >
            <Phone className="h-3 w-3" />
            <span>Keypad</span>
            {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
        </div>
      </div>

      {regError && (
        <div className="mx-4 mb-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
          {regError}
        </div>
      )}

      {/* Incoming Call Banner (inline + floating so it is never missed when scrolled) */}
      {callStatus === 'ringing_in' && (
        <>
          <div className="mx-4 mb-3 rounded-xl border border-emerald-300 bg-emerald-50 p-3 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2">
              <PhoneIncoming className="h-4 w-4 text-emerald-700 animate-bounce" />
              <div>
                <p className="text-xs font-semibold text-emerald-950">Incoming · {remoteLabel}</p>
                <p className="text-[11px] text-emerald-800">WebRTC audio ready</p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                onClick={() => void answerIncoming()}
                className="h-8 bg-[#059669] hover:bg-[#047857] text-white border-0"
              >
                <Phone className="h-3.5 w-3.5" /> Answer
              </Button>
              <Button size="sm" variant="danger" className="h-8" onClick={() => void hangupCall()}>
                <PhoneOff className="h-3.5 w-3.5" /> Decline
              </Button>
            </div>
          </div>

          <div className="fixed bottom-5 right-5 z-50 w-80 rounded-2xl border-2 border-emerald-400 bg-white shadow-2xl p-4 space-y-3">
            <div className="flex items-center gap-2.5">
              <span className="h-10 w-10 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                <PhoneIncoming className="h-5 w-5 animate-bounce" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#111827] truncate">Incoming Call ({extension})</p>
                <p className="text-xs text-[#4B5563] truncate">From: {remoteLabel}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                onClick={() => void answerIncoming()}
                className="flex-1 h-9 bg-[#059669] hover:bg-[#047857] text-white border-0"
              >
                <Phone className="h-4 w-4" /> Answer
              </Button>
              <Button size="sm" variant="danger" className="flex-1 h-9" onClick={() => void hangupCall()}>
                <PhoneOff className="h-4 w-4" /> Decline
              </Button>
            </div>
          </div>
        </>
      )}

      {/* Active Call Controls */}
      {(callStatus === 'calling' || callStatus === 'connected' || callStatus === 'on_hold') && (
        <div className="mx-4 mb-3 rounded-xl bg-[#0A0F14] text-white p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[10px] uppercase tracking-wider text-emerald-400 font-semibold">
                {callStatus === 'calling' ? 'Dialing...' : callStatus === 'on_hold' ? 'On Hold' : 'Live Call'}
              </p>
              <p className="text-sm font-bold text-white font-mono">{remoteLabel}</p>
            </div>
            <span className="text-sm font-mono font-semibold text-emerald-300 tabular-nums">
              {formatTimer(elapsedSec)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" variant="secondary" className="h-8" onClick={toggleMute}>
              {muted ? <MicOff className="h-3.5 w-3.5 text-rose-600" /> : <Mic className="h-3.5 w-3.5" />}
              {muted ? 'Unmute' : 'Mute'}
            </Button>
            <Button size="sm" variant="secondary" className="h-8" onClick={toggleHold}>
              {callStatus === 'on_hold' ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
              {callStatus === 'on_hold' ? 'Resume' : 'Hold'}
            </Button>
            <Button size="sm" variant="secondary" className="h-8" onClick={() => setShowTransfer((v) => !v)}>
              <PhoneForwarded className="h-3.5 w-3.5" /> Transfer
            </Button>
            <Button size="sm" variant="danger" className="h-8 ml-auto" onClick={() => void hangupCall()}>
              <PhoneOff className="h-3.5 w-3.5" /> End
            </Button>
          </div>

          {showTransfer && (
            <div className="flex items-center gap-2 pt-2 border-t border-white/10">
              <input
                type="text"
                value={transferTarget}
                onChange={(e) => setTransferTarget(e.target.value)}
                placeholder="Extension (e.g. 1002)"
                className="flex-1 h-8 px-2.5 rounded-lg bg-white/10 border border-white/15 text-xs text-white placeholder:text-slate-400"
              />
              <Button size="sm" className="h-8" onClick={() => void executeTransfer()}>
                Transfer
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Expandable Dialpad + Quick Targets */}
      {expanded && (
        <div className="px-4 pb-4 pt-3 border-t border-[#F1F5F9] bg-[#FAFAFB] grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <input
                  type="text"
                  value={dialTarget}
                  onChange={(e) => setDialTarget(e.target.value)}
                  placeholder="Enter number or extension..."
                  className="w-full h-9 pl-3 pr-8 rounded-xl border border-[#E5E7EB] bg-white text-sm font-mono font-medium text-[#111827] focus:outline-none focus:border-[#10B981]"
                />
                {dialTarget.length > 0 && (
                  <button
                    type="button"
                    aria-label="Backspace"
                    onClick={() => setDialTarget((prev) => prev.slice(0, -1))}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-[#374151] p-1"
                  >
                    <Delete className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <Button
                size="sm"
                disabled={regStatus !== 'registered' || callStatus !== 'idle' || !dialTarget.trim()}
                onClick={() => void startCall()}
                className="h-9 px-4 rounded-xl whitespace-nowrap bg-[#059669] hover:bg-[#047857] text-white border-0 shrink-0"
              >
                <Phone className="h-3.5 w-3.5" /> Call
              </Button>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              {DTMF_KEYS.map((key) => (
                <button
                  key={key.digit}
                  type="button"
                  onClick={() => sendDtmf(key.digit)}
                  className="h-10 rounded-xl border border-[#E5E7EB] bg-white hover:bg-[#F3F4F6] active:scale-[0.98] flex flex-col items-center justify-center transition-all"
                >
                  <span className="text-sm font-mono font-semibold text-[#111827] leading-none">
                    {key.digit}
                  </span>
                  {key.sub && (
                    <span className="text-[8.5px] font-semibold tracking-widest text-[#9CA3AF] mt-0.5 leading-none">
                      {key.sub}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <p className="text-[10.5px] font-semibold uppercase tracking-wider text-[#6B7280]">
                Local Test Targets
              </p>
              {(creds?.localTestTargets ?? [
                { label: 'Echo Audio Test', target: '*43', description: 'Verify mic & speaker' },
                { label: 'Extension 1001', target: '1001', description: 'Local browser peer' },
                { label: 'Extension 1002', target: '1002', description: 'Local browser peer' },
              ]).map((t) => (
                <button
                  key={t.target}
                  type="button"
                  disabled={regStatus !== 'registered' || callStatus !== 'idle'}
                  onClick={() => {
                    setDialTarget(t.target);
                    void startCall(t.target);
                  }}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white border border-[#E5E7EB] hover:border-emerald-300 disabled:opacity-50 text-left transition-colors"
                >
                  <span className="text-xs font-medium text-[#111827] truncate">{t.label}</span>
                  <span className="text-[11px] font-mono font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md shrink-0">
                    {t.target}
                  </span>
                </button>
              ))}
            </div>

            <div className="pt-2 border-t border-[#E5E7EB] space-y-2">
              <div className="flex items-center justify-between text-[11px] text-[#6B7280]">
                <span className="inline-flex items-center gap-1 font-medium">
                  <Mic className="h-3 w-3" /> Mic: {micPermission}
                </span>
                <button
                  type="button"
                  onClick={() => void requestMicrophone()}
                  className="text-emerald-700 font-semibold hover:underline"
                >
                  Test Mic
                </button>
              </div>
              {audioInputs.length > 0 && (
                <select
                  aria-label="Audio Input Device"
                  value={selectedInputId}
                  onChange={(e) => setSelectedInputId(e.target.value)}
                  className="w-full h-8 px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-[11px] text-[#111827]"
                >
                  {audioInputs.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Microphone (${d.deviceId.slice(0, 6)})`}
                    </option>
                  ))}
                </select>
              )}
              {audioOutputs.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <Volume2 className="h-3.5 w-3.5 text-[#6B7280] shrink-0" />
                  <select
                    aria-label="Audio Output Device"
                    value={selectedOutputId}
                    onChange={(e) => setSelectedOutputId(e.target.value)}
                    className="flex-1 h-8 px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-[11px] text-[#111827]"
                  >
                    {audioOutputs.map((d) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label || `Speaker (${d.deviceId.slice(0, 6)})`}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}
