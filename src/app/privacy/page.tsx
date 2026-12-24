import Link from "next/link";

export default function PrivacyPolicyPage() {
  return (
    <main className="mx-auto max-w-2xl space-y-5 px-6 py-12 leading-relaxed">
      <h1 className="text-3xl font-semibold tracking-tight">
        Kavach Privacy Policy
      </h1>
      <section>
        <h2 className="font-semibold">Google sign-in</h2>
        <p className="text-muted">
          When you sign in with Google, Kavach receives only your basic Google
          profile name, email address, and account ID to create your private
          chat account. We never access your contacts, Drive, or other Google
          services.
        </p>
      </section>
      <section>
        <h2 className="font-semibold">Your messages</h2>
        <p className="text-muted">
          Messages, photos and voice notes are stored on our server so they can
          be delivered to you. They are not end-to-end encrypted. Unsending a
          message deletes it and its file from the server. View-once photos and
          videos are deleted about five minutes after they are opened.
        </p>
      </section>
      <section>
        <h2 className="font-semibold">Calls</h2>
        <p className="text-muted">
          Calls connect the two devices directly when possible, which can make
          your IP address visible to the other person. We do not record calls.
        </p>
      </section>
      <section>
        <h2 className="font-semibold">Safety and control</h2>
        <p className="text-muted">
          Messages from new people wait in Requests until you accept. You can
          block or report anyone, and turn on Vanish Mode in any chat.
        </p>
      </section>
      <section>
        <h2 className="font-semibold">Contact</h2>
        <p className="text-muted">
          For account or privacy requests, write to{" "}
          <a
            className="text-accent-text underline"
            href="mailto:sandeepdhakar285@gmail.com"
          >
            sandeepdhakar285@gmail.com
          </a>
          .
        </p>
      </section>
      <Link href="/" className="btn btn-primary">
        Open Kavach
      </Link>
    </main>
  );
}
