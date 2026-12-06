import type { DormantStatus, ExtensionLoadStage } from "../../shared/http-client";

function stageLabel(stage: ExtensionLoadStage): string {
  switch (stage) {
    case "configuration":
      return "configuration";
    case "import":
      return "module import";
    case "editor_bundle":
      return "editor bundle";
    case "searcher":
      return "searcher";
    case "authentication":
      return "authentication provider";
    default:
      return stage;
  }
}

/**
 * Shown in place of the page while the server is dormant: it runs just enough to say
 * that it isn't operating and why. Cleared when health reports the server operating again.
 */
export function DormantPanel({ status }: { status: DormantStatus }) {
  return (
    <div className="tome-syncing tome-dormant" role="alert">
      <h2 className="tome-syncing-title">Tome is dormant</h2>
      <p className="tome-syncing-copy">
        The server is running, but it isn&apos;t operating: {status.message}
      </p>
      {status.failures.length > 0 ? (
        <ul className="tome-dormant-failures">
          {status.failures.map((failure, index) => (
            <li key={`${failure.extensionId}-${failure.stage}-${index}`}>
              <span className="tome-dormant-extension">{failure.extensionId}</span>{" "}
              <span className="tome-dormant-stage">({stageLabel(failure.stage)})</span>:{" "}
              <span className="tome-dormant-message">{failure.message}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="tome-syncing-meta">
        This page returns by itself once the server is operating again.
      </p>
    </div>
  );
}
