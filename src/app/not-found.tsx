import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-3 p-6">
      <h1 className="text-2xl font-semibold">This page doesn&apos;t exist</h1>
      <p className="text-muted">Check the link, or go back to your chats.</p>
      <Link href="/" className="btn btn-primary mt-3 self-start">
        Open Kavach
      </Link>
    </main>
  );
}
