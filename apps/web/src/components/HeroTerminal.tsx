/**
 * Hero "live request" card — the AI-vibe counterweight to the 3D scene.
 *
 * The streaming look is pure CSS (`width` stepped animation on a clipped line), so there are no
 * timers, no re-renders, and nothing to clean up on unmount. Under `prefers-reduced-motion` the
 * animation is dropped and the full line is shown.
 */
const PROMPT = 'summarise the ledger in one line';
const REPLY =
  'Every charge is reserved before the call, settled from real usage, and appended to a ledger you can replay.';

export function HeroTerminal() {
  return (
    <figure className="hero-terminal" aria-hidden="true">
      <header className="hero-terminal-bar">
        <span className="hero-terminal-dots">
          <i />
          <i />
          <i />
        </span>
        <code>POST /v1/chat/completions</code>
        <span className="hero-terminal-status">200</span>
      </header>

      <div className="hero-terminal-body">
        <p className="hero-terminal-line">
          <span className="hero-terminal-role">user</span>
          <span className="hero-terminal-text hero-terminal-prompt">{PROMPT}</span>
        </p>
        <p className="hero-terminal-line">
          <span className="hero-terminal-role accent">assistant</span>
          <span className="hero-terminal-text hero-terminal-reply">
            {REPLY}
            <i className="hero-caret" />
          </span>
        </p>
      </div>

      <footer className="hero-terminal-foot">
        <span>
          <span className="hero-terminal-dot" /> streaming
        </span>
        <span className="muted">62 tokens</span>
        <span className="muted">$0.000184</span>
      </footer>
    </figure>
  );
}
