"use client";

import { useRef, useState } from "react";
import { Pause, Play } from "lucide-react";

const format = (sec: number) =>
  `${Math.floor(sec / 60)}:${Math.floor(sec % 60)
    .toString()
    .padStart(2, "0")}`;

export function VoiceNote({ src, mine }: { src: string; mine: boolean }) {
  const ref = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const measuringRef = useRef(false);

  return (
    <div className="flex w-60 max-w-full items-center gap-3 py-1">
      <audio
        ref={ref}
        src={src}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const el = e.currentTarget;
          if (Number.isFinite(el.duration)) setDuration(el.duration);
          else {
            // Browser recordings carry no length; seeking far ahead reveals it
            measuringRef.current = true;
            el.currentTime = 1e7;
          }
        }}
        onDurationChange={(e) => {
          const el = e.currentTarget;
          if (!Number.isFinite(el.duration)) return;
          setDuration(el.duration);
          if (measuringRef.current) {
            measuringRef.current = false;
            el.currentTime = 0;
          }
        }}
        onTimeUpdate={(e) => {
          if (!measuringRef.current) setTime(e.currentTarget.currentTime);
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setTime(0)}
      />
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          const el = ref.current;
          if (!el) return;
          if (el.paused) void el.play().catch(() => {});
          else el.pause();
        }}
        aria-label={playing ? "Pause voice message" : "Play voice message"}
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
          mine ? "bg-white/20" : "bg-hover"
        }`}
      >
        {playing ? (
          <Pause className="h-5 w-5" />
        ) : (
          <Play className="ml-0.5 h-5 w-5" />
        )}
      </button>
      <input
        type="range"
        min={0}
        max={duration || 1}
        step={0.01}
        value={Math.min(time, duration || 1)}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => {
          if (ref.current) ref.current.currentTime = Number(e.target.value);
        }}
        aria-label="Position"
        className={`h-1 min-w-0 flex-1 ${mine ? "accent-white" : "accent-accent"}`}
      />
      <span className="w-9 shrink-0 text-right text-sm tabular-nums">
        {format(playing || time ? time : duration)}
      </span>
    </div>
  );
}
