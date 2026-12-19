"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Socket } from "socket.io-client";
import {
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorUp,
  Phone,
  PhoneOff,
  SwitchCamera,
  Video,
  VideoOff,
} from "lucide-react";
import type { ActiveCallSession } from "@/lib/types";

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" },
  ],
};

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

interface CallOverlayProps {
  socket: Socket;
  session: ActiveCallSession;
  onUpdateStatus: (status: ActiveCallSession["status"]) => void;
  onClose: (notice?: string) => void;
}

export function CallOverlay({
  socket,
  session,
  onUpdateStatus,
  onClose,
}: CallOverlayProps) {
  const [micMuted, setMicMuted] = useState(false);
  const [camOff, setCamOff] = useState(session.callType === "audio");
  const [facingMode, setFacingMode] = useState<"user" | "environment">("user");
  const [screenSharing, setScreenSharing] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [hasRemoteVideo, setHasRemoteVideo] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const startedRef = useRef(false);

  const cleanupMedia = useCallback(() => {
    try {
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
      pcRef.current?.close();
      pcRef.current = null;
      pendingIceRef.current = [];
    } catch {
      // Ignore cleanup errors
    }
  }, []);

  const attachLocalStreamToVideo = useCallback(() => {
    if (localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
    }
  }, []);

  const initPeerAndStream = useCallback(
    async (wantVideo: boolean): Promise<RTCPeerConnection> => {
      if (pcRef.current) return pcRef.current;

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: wantVideo ? { facingMode: "user" } : false,
        });
      } catch {
        // Fallback to audio-only if camera blocked/missing
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: false,
          });
          setCamOff(true);
        } catch {
          setMediaError("Microphone permission is required for calls.");
          throw new Error("Microphone permission denied");
        }
      }

      localStreamRef.current = stream;
      attachLocalStreamToVideo();

      const pc = new RTCPeerConnection(ICE_SERVERS);
      pcRef.current = pc;

      const remoteStream = new MediaStream();
      remoteStreamRef.current = remoteStream;
      if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remoteStream;
      if (remoteAudioRef.current) remoteAudioRef.current.srcObject = remoteStream;

      for (const track of stream.getTracks()) {
        pc.addTrack(track, stream);
      }

      pc.ontrack = (ev) => {
        for (const t of ev.streams[0]?.getTracks() || [ev.track]) {
          remoteStream.addTrack(t);
          if (t.kind === "video") {
            setHasRemoteVideo(true);
          }
        }
        if (remoteVideoRef.current) {
          remoteVideoRef.current.srcObject = remoteStream;
        }
        if (remoteAudioRef.current) {
          remoteAudioRef.current.srcObject = remoteStream;
          void remoteAudioRef.current.play().catch(() => {});
        }
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          socket.emit("call:signal", {
            callId: session.callId,
            targetUserId: session.peer.id,
            signal: { type: "ice", candidate: ev.candidate.toJSON() },
          });
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "connected") {
          onUpdateStatus("connected");
        }
      };

      return pc;
    },
    [
      attachLocalStreamToVideo,
      onUpdateStatus,
      session.callId,
      session.peer.id,
      socket,
    ]
  );

  // Sync video refs when switching minimized/expanded
  useEffect(() => {
    attachLocalStreamToVideo();
    if (remoteVideoRef.current && remoteStreamRef.current) {
      remoteVideoRef.current.srcObject = remoteStreamRef.current;
    }
    if (remoteAudioRef.current && remoteStreamRef.current) {
      remoteAudioRef.current.srcObject = remoteStreamRef.current;
    }
  }, [minimized, attachLocalStreamToVideo]);

  // Call duration timer when connected
  useEffect(() => {
    if (session.status !== "connected") return;
    const t = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [session.status]);

  // Signaling listeners
  useEffect(() => {
    const onAccepted = async (data: { callId: string }) => {
      if (data.callId !== session.callId || startedRef.current) return;
      startedRef.current = true;
      onUpdateStatus("connecting");
      try {
        const pc = await initPeerAndStream(session.callType === "video");
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        socket.emit("call:signal", {
          callId: session.callId,
          targetUserId: session.peer.id,
          signal: { type: "offer", sdp: offer },
        });
      } catch {
        socket.emit("call:end", { callId: session.callId });
        cleanupMedia();
        onClose("Could not access microphone/camera.");
      }
    };

    const onSignal = async (data: {
      callId: string;
      fromUserId: string;
      signal: {
        type: "offer" | "answer" | "ice";
        sdp?: RTCSessionDescriptionInit;
        candidate?: RTCIceCandidateInit;
      };
    }) => {
      if (data.callId !== session.callId) return;
      try {
        if (data.signal.type === "offer" && data.signal.sdp) {
          const pc = await initPeerAndStream(session.callType === "video");
          await pc.setRemoteDescription(
            new RTCSessionDescription(data.signal.sdp)
          );
          for (const c of pendingIceRef.current) {
            await pc.addIceCandidate(new RTCIceCandidate(c));
          }
          pendingIceRef.current = [];
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          socket.emit("call:signal", {
            callId: session.callId,
            targetUserId: session.peer.id,
            signal: { type: "answer", sdp: answer },
          });
          onUpdateStatus("connected");
        } else if (data.signal.type === "answer" && data.signal.sdp) {
          const pc = pcRef.current;
          if (!pc) return;
          await pc.setRemoteDescription(
            new RTCSessionDescription(data.signal.sdp)
          );
          for (const c of pendingIceRef.current) {
            await pc.addIceCandidate(new RTCIceCandidate(c));
          }
          pendingIceRef.current = [];
          onUpdateStatus("connected");
        } else if (data.signal.type === "ice" && data.signal.candidate) {
          const pc = pcRef.current;
          if (pc && pc.remoteDescription) {
            await pc.addIceCandidate(
              new RTCIceCandidate(data.signal.candidate)
            );
          } else {
            pendingIceRef.current.push(data.signal.candidate);
          }
        }
      } catch {
        // Ignore transient signaling errors
      }
    };

    const onRejected = (data: { callId: string; reason?: string }) => {
      if (data.callId !== session.callId) return;
      cleanupMedia();
      onClose(data.reason || "Call declined.");
    };

    const onEnded = (data: { callId: string }) => {
      if (data.callId !== session.callId) return;
      cleanupMedia();
      onClose();
    };

    socket.on("call:accepted", onAccepted);
    socket.on("call:signal", onSignal);
    socket.on("call:rejected", onRejected);
    socket.on("call:ended", onEnded);

    return () => {
      socket.off("call:accepted", onAccepted);
      socket.off("call:signal", onSignal);
      socket.off("call:rejected", onRejected);
      socket.off("call:ended", onEnded);
    };
  }, [
    cleanupMedia,
    initPeerAndStream,
    onClose,
    onUpdateStatus,
    session.callId,
    session.callType,
    session.peer.id,
    socket,
  ]);

  useEffect(() => {
    return () => cleanupMedia();
  }, [cleanupMedia]);

  const handleAcceptIncoming = async () => {
    onUpdateStatus("connecting");
    try {
      await initPeerAndStream(session.callType === "video");
      socket.emit("call:accept", { callId: session.callId });
    } catch {
      socket.emit("call:reject", {
        callId: session.callId,
        reason: "Mic/camera unavailable",
      });
      cleanupMedia();
      onClose("Microphone permission is needed to answer calls.");
    }
  };

  const handleDeclineOrEnd = () => {
    if (session.direction === "incoming" && session.status === "ringing") {
      socket.emit("call:reject", {
        callId: session.callId,
        reason: "Declined",
      });
    } else {
      socket.emit("call:end", { callId: session.callId });
    }
    cleanupMedia();
    onClose();
  };

  const toggleMic = () => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextMuted = !micMuted;
    stream.getAudioTracks().forEach((t) => {
      t.enabled = !nextMuted;
    });
    setMicMuted(nextMuted);
  };

  const toggleCamera = async () => {
    const stream = localStreamRef.current;
    const pc = pcRef.current;
    if (!stream) return;
    const videoTracks = stream.getVideoTracks();
    if (videoTracks.length > 0) {
      const nextOff = !camOff;
      videoTracks.forEach((t) => {
        t.enabled = !nextOff;
      });
      setCamOff(nextOff);
    } else if (camOff && pc) {
      // Upgrade audio call to video call
      try {
        const camStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode },
        });
        const newTrack = camStream.getVideoTracks()[0];
        if (newTrack) {
          stream.addTrack(newTrack);
          pc.addTrack(newTrack, stream);
          attachLocalStreamToVideo();
          setCamOff(false);
        }
      } catch {
        setMediaError("Camera unavailable.");
      }
    }
  };

  const switchCamera = async () => {
    const stream = localStreamRef.current;
    const pc = pcRef.current;
    if (!stream || !pc) return;
    const nextMode = facingMode === "user" ? "environment" : "user";
    try {
      const newCam = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: nextMode },
      });
      const newTrack = newCam.getVideoTracks()[0];
      if (!newTrack) return;
      const sender = pc.getSenders().find((s) => s.track?.kind === "video");
      if (sender) await sender.replaceTrack(newTrack);
      stream.getVideoTracks().forEach((t) => {
        t.stop();
        stream.removeTrack(t);
      });
      stream.addTrack(newTrack);
      attachLocalStreamToVideo();
      setFacingMode(nextMode);
      setCamOff(false);
    } catch {
      // Ignore if single camera device
    }
  };

  const toggleScreenShare = async () => {
    const pc = pcRef.current;
    const stream = localStreamRef.current;
    if (!pc || !stream) return;

    if (screenSharing) {
      try {
        const camStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode },
        });
        const camTrack = camStream.getVideoTracks()[0];
        const sender = pc.getSenders().find((s) => s.track?.kind === "video");
        if (sender && camTrack) await sender.replaceTrack(camTrack);
        stream.getVideoTracks().forEach((t) => {
          t.stop();
          stream.removeTrack(t);
        });
        if (camTrack) stream.addTrack(camTrack);
        attachLocalStreamToVideo();
        setScreenSharing(false);
      } catch {
        setScreenSharing(false);
      }
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
      });
      const screenTrack = displayStream.getVideoTracks()[0];
      if (!screenTrack) return;
      const sender = pc.getSenders().find((s) => s.track?.kind === "video");
      if (sender) {
        await sender.replaceTrack(screenTrack);
      } else {
        pc.addTrack(screenTrack, stream);
      }
      screenTrack.onended = () => {
        setScreenSharing(false);
      };
      setScreenSharing(true);
      setCamOff(false);
    } catch {
      // User cancelled screen picker
    }
  };

  return (
    <>
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {minimized ? (
        <div className="fixed bottom-20 right-4 z-50 flex items-center gap-3 rounded-2xl border border-white/15 bg-[#121218]/95 backdrop-blur-2xl px-3.5 py-2.5 shadow-2xl animate-soft-pop">
          <div
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
            style={{ backgroundColor: session.peer.avatarColor }}
          >
            {session.peer.username.slice(0, 2).toUpperCase()}
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-white truncate max-w-[120px]">
              @{session.peer.username}
            </div>
            <div className="text-[11px] font-mono text-emerald-400">
              {session.status === "connected"
                ? formatDuration(elapsedSec)
                : session.status}
            </div>
          </div>
          <button
            onClick={() => setMinimized(false)}
            className="rounded-full bg-white/10 p-2 text-white hover:bg-white/20"
            title="Expand call"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={handleDeclineOrEnd}
            className="rounded-full bg-rose-600 p-2 text-white hover:bg-rose-500"
            title="End call"
          >
            <PhoneOff className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : (
        <div className="fixed inset-0 z-50 flex flex-col bg-[#050508] text-white">
          {/* Remote Video or Ambient Audio Backdrop */}
          <div className="relative flex-1 overflow-hidden flex items-center justify-center">
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              className={`h-full w-full object-cover ${
                hasRemoteVideo && session.status === "connected"
                  ? "block"
                  : "hidden"
              }`}
            />

            {(!hasRemoteVideo || session.status !== "connected") && (
              <div className="relative flex flex-col items-center justify-center p-6 text-center">
                <div className="pointer-events-none absolute h-72 w-72 rounded-full bg-fuchsia-600/15 blur-[100px]" />
                <div className="relative mb-5">
                  {session.status === "ringing" && (
                    <span className="absolute -inset-2 rounded-full bg-gradient-to-tr from-[#feda75] via-[#d62976] to-[#4f5bd5] opacity-40 animate-ping" />
                  )}
                  <div className="relative h-28 w-28 rounded-full bg-gradient-to-tr from-[#feda75] via-[#d62976] to-[#4f5bd5] p-[3px] shadow-2xl">
                    <div
                      className="flex h-full w-full items-center justify-center rounded-full text-2xl font-bold text-white"
                      style={{ backgroundColor: session.peer.avatarColor }}
                    >
                      {session.peer.username.slice(0, 2).toUpperCase()}
                    </div>
                  </div>
                </div>

                <h2 className="text-xl font-bold tracking-tight text-white">
                  @{session.peer.username}
                </h2>
                <p className="mt-1.5 text-sm text-zinc-300">
                  {session.status === "ringing"
                    ? session.direction === "incoming"
                      ? `Incoming ${session.callType} call...`
                      : "Ringing..."
                    : session.status === "connecting"
                    ? "Connecting..."
                    : formatDuration(elapsedSec)}
                </p>
                {mediaError && (
                  <p className="mt-3 text-xs text-rose-400">{mediaError}</p>
                )}
              </div>
            )}

            {/* Top Floating Bar */}
            <div className="absolute inset-x-0 top-0 flex items-center justify-between p-4 bg-gradient-to-b from-black/70 to-transparent">
              <div className="flex items-center gap-2 rounded-full bg-black/45 backdrop-blur-md border border-white/10 px-3.5 py-1.5 text-xs">
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                <span className="font-semibold">@{session.peer.username}</span>
                {session.status === "connected" && (
                  <span className="font-mono text-zinc-300">
                    · {formatDuration(elapsedSec)}
                  </span>
                )}
              </div>

              {session.status !== "ringing" && (
                <button
                  onClick={() => setMinimized(true)}
                  className="rounded-full bg-black/45 backdrop-blur-md border border-white/10 p-2.5 text-white hover:bg-white/15 transition"
                  title="Minimize call"
                >
                  <Minimize2 className="h-4 w-4" />
                </button>
              )}
            </div>

            {/* Local Picture-in-Picture Video */}
            {!camOff && (
              <video
                ref={localVideoRef}
                autoPlay
                muted
                playsInline
                className={`absolute bottom-4 right-4 h-36 w-24 sm:h-44 sm:w-32 rounded-2xl object-cover border border-white/20 shadow-2xl bg-black ${
                  facingMode === "user" && !screenSharing ? "scale-x-[-1]" : ""
                }`}
              />
            )}
          </div>

          {/* Bottom Instagram-style Call Control Dock */}
          <div className="border-t border-white/[0.08] bg-[#0b0b10]/95 backdrop-blur-2xl px-6 py-5 flex items-center justify-center gap-4">
            {session.direction === "incoming" && session.status === "ringing" ? (
              <>
                <button
                  onClick={handleDeclineOrEnd}
                  className="flex h-14 w-14 items-center justify-center rounded-full bg-rose-600 text-white shadow-lg shadow-rose-600/30 hover:bg-rose-500 transition"
                  title="Decline"
                >
                  <PhoneOff className="h-6 w-6" />
                </button>
                <button
                  onClick={handleAcceptIncoming}
                  className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500 text-white shadow-lg shadow-emerald-500/30 hover:bg-emerald-400 transition"
                  title="Accept"
                >
                  {session.callType === "video" ? (
                    <Video className="h-6 w-6" />
                  ) : (
                    <Phone className="h-6 w-6" />
                  )}
                </button>
              </>
            ) : (
              <>
                <button
                  onClick={toggleMic}
                  className={`flex h-12 w-12 items-center justify-center rounded-full border transition ${
                    micMuted
                      ? "bg-white text-black border-white"
                      : "bg-white/10 text-white border-white/10 hover:bg-white/20"
                  }`}
                  title={micMuted ? "Unmute" : "Mute"}
                >
                  {micMuted ? (
                    <MicOff className="h-5 w-5" />
                  ) : (
                    <Mic className="h-5 w-5" />
                  )}
                </button>

                <button
                  onClick={toggleCamera}
                  className={`flex h-12 w-12 items-center justify-center rounded-full border transition ${
                    camOff
                      ? "bg-white text-black border-white"
                      : "bg-white/10 text-white border-white/10 hover:bg-white/20"
                  }`}
                  title={camOff ? "Turn camera on" : "Turn camera off"}
                >
                  {camOff ? (
                    <VideoOff className="h-5 w-5" />
                  ) : (
                    <Video className="h-5 w-5" />
                  )}
                </button>

                {!camOff && (
                  <button
                    onClick={switchCamera}
                    className="flex h-12 w-12 items-center justify-center rounded-full bg-white/10 border border-white/10 text-white hover:bg-white/20 transition"
                    title="Switch camera"
                  >
                    <SwitchCamera className="h-5 w-5" />
                  </button>
                )}

                <button
                  onClick={toggleScreenShare}
                  className={`hidden sm:flex h-12 w-12 items-center justify-center rounded-full border transition ${
                    screenSharing
                      ? "bg-[#0095f6] text-white border-[#0095f6]"
                      : "bg-white/10 text-white border-white/10 hover:bg-white/20"
                  }`}
                  title="Share screen"
                >
                  <MonitorUp className="h-5 w-5" />
                </button>

                <button
                  onClick={handleDeclineOrEnd}
                  className="flex h-12 px-6 items-center justify-center gap-2 rounded-full bg-rose-600 text-white font-semibold text-sm shadow-lg shadow-rose-600/30 hover:bg-rose-500 transition"
                  title="End call"
                >
                  <PhoneOff className="h-5 w-5" />
                  <span className="hidden sm:inline">End</span>
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
