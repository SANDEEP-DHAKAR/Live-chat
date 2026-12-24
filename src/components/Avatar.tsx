import type { PublicUser } from "@/lib/types";

export function Avatar({
  user,
  className = "h-11 w-11 text-sm",
  showOnline = false,
}: {
  user: Pick<PublicUser, "displayName" | "username" | "avatarColor" | "online">;
  className?: string;
  showOnline?: boolean;
}) {
  const initials = (user.displayName || user.username)
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => Array.from(w)[0] ?? "")
    .join("")
    .toUpperCase();
  return (
    <span
      aria-hidden="true"
      className={`relative flex shrink-0 select-none items-center justify-center rounded-full font-semibold text-white ${className}`}
      style={{ backgroundColor: user.avatarColor }}
    >
      {initials}
      {showOnline && user.online && (
        <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-bg bg-ok" />
      )}
    </span>
  );
}
