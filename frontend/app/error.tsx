"use client";

/** Shown instead of a blank page if the interface itself fails. Nothing saved is lost. */
export default function InterfaceError({ reset }: { reset: () => void }) {
  return (
    <div className="empty" role="alert">
      <h2>The page ran into a problem</h2>
      <p>Your documents and saved chats are safe.</p>
      <button className="primary" onClick={reset}>
        Try again
      </button>
    </div>
  );
}
