import Link from "next/link";
import { ShieldCheck } from "lucide-react";

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen bg-[#050507] text-zinc-200 flex items-center justify-center p-6">
      <div className="max-w-2xl w-full rounded-3xl border border-white/10 bg-[#0d0d12] p-8 space-y-5 shadow-2xl">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#0095f6]/15 text-[#38a1ff]">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-white">
              Kavach Privacy Policy
            </h1>
            <p className="text-xs text-zinc-400">
              Simple, transparent privacy for safe conversations
            </p>
          </div>
        </div>

        <div className="space-y-3 text-sm text-zinc-300 leading-relaxed">
          <p>
            <strong>1. Minimal Data:</strong> When you sign in with Google,
            Kavach receives only your basic Google profile name, email address,
            and account ID to create your private chat account. We never access
            your contacts, Drive, or other Google services.
          </p>
          <p>
            <strong>2. Safety &amp; Control:</strong> Incoming messages from
            new people stay in Message Requests until you accept. You can enable
            Vanish Mode, 4-Digit App Lock, Safe Photo Blur, or Block/Report any
            account at any time.
          </p>
          <p>
            <strong>3. Contact:</strong> For account or privacy requests,
            reach out to{" "}
            <span className="text-white font-medium">
              sandeepdhakar285@gmail.com
            </span>
            .
          </p>
        </div>

        <Link
          href="/"
          className="inline-flex items-center justify-center rounded-2xl bg-[#0095f6] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#1877f2] transition"
        >
          Back to Kavach Chat
        </Link>
      </div>
    </div>
  );
}
