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
import { startRinging } from "@/lib/sounds";
import type { ActiveCallSession } from "@/lib/types";
import { Avatar } from "./Avatar";

const CONNECT_TIMEOUT_MS = 30_000;
const RECONNECT_TIMEOUT_MS = 20_000;

type Phase = "ringing" | "connecting" | "connected" | "reconnecting";

type Signal =
  | { type: "description"; description: RTCSessionDescriptionInit }
  | { type: "candidate"; candidate: RTCIceCandidateInit }
  | { type: "restart" }
  | { type: "state"; camera: boolean; mic: boolean };

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  return `${m}:${(sec % 60).toString().padStart(2, "0")}`;
}

const stopTracks = (tracks: MediaStreamTrack[]) =>
  tracks.forEach((t) => t.stop());

export function CallOverlay({
  socket,
  session,
  onClose,
}: {
  socket: Socket;
  session: ActiveCallSession;
  onClose: (notice?: string) => void;
}) {
  const { callId, callType, peer, direction, iceServers } = session;
  const isCaller = direction === "outgoing";

  const [phase, setPhase] = useState<Phase>("ringing");
  const [micOn, setMicOn] = useState(true);
  const [cameraOn, setCameraOn] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [canSwitchCamera, setCanSwitchCamera] = useState(false);
  const [remote, setRemote] = useState({ camera: false, mic: true });
  const [minimized, setMinimized] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [hint, setHint] = useState<string | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const audioTrackRef = useRef<MediaStreamTrack | null>(null);
  const videoTrackRef = useRef<MediaStreamTrack | null>(null);
  const mediaRef = useRef<Promise<void> | null>(null);
  const closedRef = useRef(false);
  const cameraBeforeShareRef = useRef(false);
  const lossTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined
  );
  const connectedAtRef = useRef(0);
  const stateRef = useRef({ camera: false, mic: true });
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const sendSignal = useCallback(
    (signal: Signal) => socket.emit("call:signal", { callId, signal }),
    [socket, callId]
  );

  const releaseMedia = useCallback(() => {
    clearTimeout(lossTimerRef.current);
    if (audioTrackRef.current) stopTracks([audioTrackRef.current]);
    if (videoTrackRef.current) stopTracks([videoTrackRef.current]);
    audioTrackRef.current = null;
    videoTrackRef.current = null;
    pcRef.current?.close();
    pcRef.current = null;
  }, []);

  const close = useCallback(
    (notice?: string) => {
      if (closedRef.current) return;
      closedRef.current = true;
      releaseMedia();
      onCloseRef.current(notice);
    },
    [releaseMedia]
  );

  const hangUp = useCallback(
    (notice?: string) => {
      socket.emit("call:end", { callId });
      close(notice);
    },
    [socket, callId, close]
  );

  const publishState = useCallback(
    (patch: Partial<{ camera: boolean; mic: boolean }>) => {
      stateRef.current = { ...stateRef.current, ...patch };
      sendSignal({ type: "state", ...stateRef.current });
    },
    [sendSignal]
  );

  /** Swaps what we send as video. No renegotiation: the slot always exists. */
  const setVideoTrack = useCallback(
    async (track: MediaStreamTrack | null) => {
      const previous = videoTrackRef.current;
      videoTrackRef.current = track;
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = track ? new MediaStream([track]) : null;
      }
      setCameraOn(Boolean(track));
      const slot = pcRef.current
        ?.getTransceivers()
        .find((t) => t.receiver.track.kind === "video");
      await slot?.sender.replaceTrack(track);
      if (previous && previous !== track) previous.stop();
      publishState({ camera: Boolean(track) });
    },
    [publishState]
  );

  /** Asks for the microphone (and camera) once; later calls share the result. */
  const prepareMedia = useCallback(() => {
    mediaRef.current ??= (async () => {
      const keep = (stream: MediaStream) => {
        if (closedRef.current) {
          stopTracks(stream.getTracks());
          throw new Error("Call closed");
        }
        if (audioTrackRef.current) stopTracks([audioTrackRef.current]);
        audioTrackRef.current = stream.getAudioTracks()[0] ?? null;
      };
      if (callType === "video") {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: { facingMode: "user" },
          });
          keep(stream);
          await setVideoTrack(stream.getVideoTracks()[0] ?? null);
          const devices = await navigator.mediaDevices.enumerateDevices();
          setCanSwitchCamera(
            devices.filter((d) => d.kind === "videoinput").length > 1
          );
          return;
        } catch {
          if (closedRef.current) throw new Error("Call closed");
          setHint("Camera unavailable. Continuing with audio.");
        }
      }
      keep(await navigator.mediaDevices.getUserMedia({ audio: true }));
    })();
    return mediaRef.current;
  }, [callType, setVideoTrack]);

  // Ring until answered
  useEffect(() => {
    if (phase !== "ringing") return;
    return startRinging(direction);
  }, [phase, direction]);

  useEffect(() => {
    if (phase !== "connected" && phase !== "reconnecting") return;
    const timer = setInterval(
      () => setElapsed(Math.floor((Date.now() - connectedAtRef.current) / 1000)),
      500
    );
    return () => clearInterval(timer);
  }, [phase]);

  useEffect(() => {
    closedRef.current = false;
    let queue: Promise<void> = Promise.resolve();
    const pendingCandidates: RTCIceCandidateInit[] = [];
    let started = false;

    const armLossTimer = (ms: number, notice: string) => {
      clearTimeout(lossTimerRef.current);
      lossTimerRef.current = setTimeout(() => hangUp(notice), ms);
    };

    const sendOffer = async (iceRestart = false) => {
      const pc = pcRef.current;
      if (!pc) return;
      const offer = await pc.createOffer({ iceRestart });
      await pc.setLocalDescription(offer);
      sendSignal({ type: "description", description: offer });
    };

    /** Only the caller makes offers, so the two sides can never collide. */
    const recover = () => {
      if (isCaller) void sendOffer(true).catch(console.error);
      else sendSignal({ type: "restart" });
    };

    const createPeer = () => {
      const pc = new RTCPeerConnection({ iceServers });
      pcRef.current = pc;
      const remoteStream = new MediaStream();
      if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remoteStream;
      if (remoteAudioRef.current) remoteAudioRef.current.srcObject = remoteStream;

      pc.ontrack = ({ track }) => {
        remoteStream.addTrack(track);
        void remoteAudioRef.current?.play().catch(() => {});
        void remoteVideoRef.current?.play().catch(() => {});
      };
      pc.onicecandidate = ({ candidate }) => {
        if (candidate) {
          sendSignal({ type: "candidate", candidate: candidate.toJSON() });
        }
      };
      pc.onconnectionstatechange = () => {
        if (pc !== pcRef.current) return;
        if (pc.connectionState === "connected") {
          clearTimeout(lossTimerRef.current);
          connectedAtRef.current ||= Date.now();
          setPhase("connected");
          publishState({});
        } else if (pc.connectionState === "disconnected") {
          setPhase("reconnecting");
          armLossTimer(RECONNECT_TIMEOUT_MS, "Connection lost.");
        } else if (pc.connectionState === "failed") {
          if (connectedAtRef.current) setPhase("reconnecting");
          recover();
        }
      };
      return pc;
    };

    const startAsCaller = async () => {
      if (started) return;
      started = true;
      setPhase("connecting");
      armLossTimer(
        CONNECT_TIMEOUT_MS,
        "Couldn't connect. One of you may be on a restricted network."
      );
      try {
        await prepareMedia();
        const pc = createPeer();
        // Both slots exist from the start, so the camera can be turned on later
        pc.addTransceiver(audioTrackRef.current ?? "audio");
        pc.addTransceiver(videoTrackRef.current ?? "video");
        await sendOffer();
      } catch (err) {
        console.error("Call setup error:", err);
        hangUp("The call couldn't start.");
      }
    };

    const handleSignal = async (signal: Signal) => {
      if (signal.type === "state") {
        setRemote({ camera: Boolean(signal.camera), mic: Boolean(signal.mic) });
        return;
      }
      if (signal.type === "restart") {
        if (isCaller) await sendOffer(true);
        return;
      }
      if (signal.type === "candidate") {
        const pc = pcRef.current;
        if (pc?.remoteDescription) await pc.addIceCandidate(signal.candidate);
        else pendingCandidates.push(signal.candidate);
        return;
      }

      const isFirstOffer = !isCaller && !pcRef.current;
      if (isFirstOffer) await prepareMedia();
      const pc = pcRef.current ?? createPeer();
      await pc.setRemoteDescription(signal.description);
      if (isFirstOffer) {
        for (const slot of pc.getTransceivers()) {
          slot.direction = "sendrecv";
          await slot.sender.replaceTrack(
            slot.receiver.track.kind === "video"
              ? videoTrackRef.current
              : audioTrackRef.current
          );
        }
      }
      for (const c of pendingCandidates.splice(0)) await pc.addIceCandidate(c);
      if (signal.description.type === "offer") {
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendSignal({ type: "description", description: answer });
      }
    };

    const isThisCall = (data: { callId: string }) => data.callId === callId;

    const onAccepted = (data: { callId: string }) => {
      if (isThisCall(data) && isCaller) void startAsCaller();
    };
    const onSignal = (data: { callId: string; signal: Signal }) => {
      if (!isThisCall(data)) return;
      // One at a time: candidates must wait for the description before them
      queue = queue
        .then(() => handleSignal(data.signal))
        .catch((err) => console.error("Call signal error:", err));
    };
    const onEnded = (data: { callId: string; reason?: string }) => {
      if (isThisCall(data)) close(data.reason);
    };
    const onTaken = (data: { callId: string }) => {
      if (isThisCall(data)) close();
    };
    const onSessionReady = (data: { callId: string | null }) => {
      if (data.callId !== callId) {
        close("Call ended");
        return;
      }
      socket.emit(
        "call:rejoin",
        { callId },
        (res: { ok?: boolean; accepted?: boolean }) => {
          if (!res?.ok) close("Call ended");
          else if (isCaller && res.accepted && !started) void startAsCaller();
          else if (
            pcRef.current &&
            pcRef.current.connectionState !== "connected"
          ) {
            recover();
          }
        }
      );
    };
    const onPageHide = () => socket.emit("call:end", { callId });

    socket.on("call:accepted", onAccepted);
    socket.on("call:signal", onSignal);
    socket.on("call:ended", onEnded);
    socket.on("call:taken", onTaken);
    socket.on("session:ready", onSessionReady);
    window.addEventListener("pagehide", onPageHide);

    // Ask for permission while it rings, so answering connects right away
    if (isCaller) {
      prepareMedia().catch(() => {
        if (!closedRef.current) {
          hangUp("Allow microphone access in your browser to make calls.");
        }
      });
    }

    return () => {
      socket.off("call:accepted", onAccepted);
      socket.off("call:signal", onSignal);
      socket.off("call:ended", onEnded);
      socket.off("call:taken", onTaken);
      socket.off("session:ready", onSessionReady);
      window.removeEventListener("pagehide", onPageHide);
      closedRef.current = true;
      mediaRef.current = null;
      releaseMedia();
    };
  }, [
    socket,
    callId,
    isCaller,
    iceServers,
    close,
    hangUp,
    prepareMedia,
    publishState,
    releaseMedia,
    sendSignal,
  ]);

  const acceptCall = async () => {
    setPhase("connecting");
    lossTimerRef.current = setTimeout(
      () =>
        hangUp("Couldn't connect. One of you may be on a restricted network."),
      CONNECT_TIMEOUT_MS
    );
    try {
      await prepareMedia();
    } catch {
      if (!closedRef.current) {
        hangUp("Allow microphone access in your browser to answer calls.");
      }
      return;
    }
    socket.emit(
      "call:accept",
      { callId },
      (res: { ok?: boolean; error?: string }) => {
        if (!res?.ok) close(res?.error);
      }
    );
  };

  const toggleMic = () => {
    const track = audioTrackRef.current;
    if (!track) return;
    track.enabled = !track.enabled;
    setMicOn(track.enabled);
    publishState({ mic: track.enabled });
  };

  const openCamera = async (mode: "user" | "environment") => {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: mode },
    });
    if (closedRef.current) {
      stopTracks(stream.getTracks());
      return;
    }
    await setVideoTrack(stream.getVideoTracks()[0] ?? null);
    setFacing(mode);
  };

  const toggleCamera = async () => {
    setHint(null);
    try {
      if (cameraOn) await setVideoTrack(null);
      else await openCamera(facing);
    } catch {
      setHint("Camera unavailable.");
    }
  };

  const switchCamera = async () => {
    const next = facing === "user" ? "environment" : "user";
    // Phones can't open two cameras at once, so release the current one first
    await setVideoTrack(null);
    try {
      await openCamera(next);
    } catch {
      await openCamera(facing).catch(() => setHint("Camera unavailable."));
    }
  };

  const stopSharing = async () => {
    setSharing(false);
    await setVideoTrack(null);
    if (cameraBeforeShareRef.current) {
      await openCamera(facing).catch(() => setHint("Camera unavailable."));
    }
  };

  const toggleShare = async () => {
    if (sharing) {
      await stopSharing();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const track = stream.getVideoTracks()[0];
      cameraBeforeShareRef.current = cameraOn;
      track.onended = () => void stopSharing();
      await setVideoTrack(track);
      setSharing(true);
    } catch {
      // The user closed the screen picker
    }
  };

  const showRemoteVideo =
    remote.camera && (phase === "connected" || phase === "reconnecting");
  const isIncomingRing = !isCaller && phase === "ringing";
  const status =
    phase === "ringing"
      ? isCaller
        ? "Ringing…"
        : `Incoming ${callType} call`
      : phase === "connecting"
      ? "Connecting…"
      : phase === "reconnecting"
      ? "Reconnecting…"
      : formatDuration(elapsed);

  const control = (active: boolean) =>
    `flex items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
      minimized ? "h-9 w-9 [&_svg]:h-4 [&_svg]:w-4" : "h-14 w-14 [&_svg]:h-6 [&_svg]:w-6"
    } ${
      active
        ? "bg-white text-black hover:bg-white/85"
        : "bg-white/15 text-white hover:bg-white/25"
    }`;

  return (
    <div
      role="dialog"
      aria-label={`Call with ${peer.displayName}`}
      className={
        minimized
          ? "fixed right-3 top-20 z-50 flex w-52 flex-col overflow-hidden rounded-2xl bg-[#15181e] text-white shadow-2xl"
          : "fixed inset-0 z-50 flex flex-col bg-[#0d0f13] text-white"
      }
    >
      <audio ref={remoteAudioRef} autoPlay />

      <div
        className={`relative flex min-h-0 items-center justify-center overflow-hidden ${
          minimized ? "h-32" : "flex-1"
        }`}
      >
        {/* Muted: the sound comes from the audio element above */}
        <video
          ref={remoteVideoRef}
          autoPlay
          muted
          playsInline
          className={`absolute inset-0 h-full w-full object-contain ${
            showRemoteVideo ? "" : "invisible"
          }`}
        />

        {!showRemoteVideo && (
          <div className="flex flex-col items-center gap-1 p-6 text-center">
            <Avatar
              user={peer}
              className={
                minimized ? "h-14 w-14 text-lg" : "mb-4 h-32 w-32 text-4xl"
              }
            />
            {!minimized && (
              <>
                <h2 className="text-2xl font-semibold">{peer.displayName}</h2>
                <p className="text-base text-white/65" role="status">
                  {status}
                </p>
              </>
            )}
          </div>
        )}

        <div
          className={`absolute inset-x-0 top-0 flex items-center justify-between ${
            minimized ? "p-2" : "p-4"
          }`}
        >
          <span
            className={`rounded-full bg-black/55 px-3 py-1 text-sm ${
              showRemoteVideo || minimized ? "" : "invisible"
            }`}
          >
            {minimized ? status : `${peer.displayName} · ${status}`}
          </span>
          {phase !== "ringing" && (
            <button
              onClick={() => setMinimized((v) => !v)}
              className="rounded-full bg-black/55 p-2.5 hover:bg-black/75"
              aria-label={minimized ? "Expand call" : "Minimize call"}
            >
              {minimized ? (
                <Maximize2 className="h-4 w-4" />
              ) : (
                <Minimize2 className="h-5 w-5" />
              )}
            </button>
          )}
        </div>

        <video
          ref={localVideoRef}
          autoPlay
          muted
          playsInline
          aria-label="Your camera"
          className={`absolute bottom-4 right-4 h-40 w-28 rounded-2xl bg-black object-cover shadow-xl sm:h-36 sm:w-52 ${
            cameraOn && !minimized ? "" : "hidden"
          } ${facing === "user" && !sharing ? "-scale-x-100" : ""}`}
        />

        {!minimized && (hint || (phase === "connected" && !remote.mic)) && (
          <p className="absolute bottom-4 left-4 max-w-[55%] rounded-xl bg-black/60 px-3 py-2 text-sm">
            {hint ?? `${peer.displayName} is muted`}
          </p>
        )}
      </div>

      <div
        className={`flex shrink-0 items-center justify-center ${
          minimized
            ? "gap-2 p-2.5"
            : isIncomingRing
            ? "gap-20 px-4 pb-[max(3rem,env(safe-area-inset-bottom))] pt-4"
            : "gap-3 px-4 pb-[max(2rem,env(safe-area-inset-bottom))] pt-4 sm:gap-4"
        }`}
      >
        {isIncomingRing ? (
          <>
            <div className="flex flex-col items-center gap-2 text-sm">
              <button
                onClick={() => hangUp()}
                aria-label="Decline"
                className="flex h-16 w-16 items-center justify-center rounded-full bg-[#e0364c] hover:bg-[#c92b40]"
              >
                <PhoneOff className="h-7 w-7" />
              </button>
              Decline
            </div>
            <div className="flex flex-col items-center gap-2 text-sm">
              <button
                onClick={acceptCall}
                aria-label="Accept"
                autoFocus
                className="flex h-16 w-16 items-center justify-center rounded-full bg-[#1a9d62] hover:bg-[#158653]"
              >
                {callType === "video" ? (
                  <Video className="h-7 w-7" />
                ) : (
                  <Phone className="h-7 w-7" />
                )}
              </button>
              Accept
            </div>
          </>
        ) : (
          <>
            <button
              onClick={toggleMic}
              className={control(!micOn)}
              aria-label={micOn ? "Mute" : "Unmute"}
              title={micOn ? "Mute" : "Unmute"}
            >
              {micOn ? <Mic /> : <MicOff />}
            </button>
            {!sharing && (
              <button
                onClick={toggleCamera}
                className={control(cameraOn)}
                aria-label={cameraOn ? "Turn camera off" : "Turn camera on"}
                title={cameraOn ? "Turn camera off" : "Turn camera on"}
              >
                {cameraOn ? <Video /> : <VideoOff />}
              </button>
            )}
            {!minimized && cameraOn && !sharing && canSwitchCamera && (
              <button
                onClick={switchCamera}
                className={control(false)}
                aria-label="Switch camera"
                title="Switch camera"
              >
                <SwitchCamera />
              </button>
            )}
            {!minimized && (
              <button
                onClick={toggleShare}
                className={`${control(sharing)} max-sm:hidden`}
                aria-label={sharing ? "Stop sharing" : "Share screen"}
                title={sharing ? "Stop sharing" : "Share screen"}
              >
                <MonitorUp />
              </button>
            )}
            <button
              onClick={() => hangUp()}
              aria-label="End call"
              title="End call"
              className={`flex items-center justify-center rounded-full bg-[#e0364c] hover:bg-[#c92b40] ${
                minimized ? "h-9 w-9" : "h-14 w-14"
              }`}
            >
              <PhoneOff className={minimized ? "h-4 w-4" : "h-6 w-6"} />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
