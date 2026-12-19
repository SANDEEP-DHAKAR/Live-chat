import Link from "next/link";
import { Shield } from "lucide-react";

export default function NotFound() {
  return (
    <div className="min-h-screen bg-[#070b11] text-slate-100 flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-2xl border border-slate-800 bg-[#0d1420] p-8 text-center shadow-2xl">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
          <Shield className="h-6 w-6" />
        </div>
        <h1 className="text-xl font-bold text-white">Vault Page Not Found</h1>
        <p className="mt-2 text-sm text-slate-400">
          This route does not exist or the temporary session has already been
          wiped.
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex items-center justify-center rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-emerald-400 transition"
        >
          Return to Safe Lobby
        </Link>
      </div>
    </div>
  );
}
