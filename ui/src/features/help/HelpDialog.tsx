import { useOpenKnownFolder, useOpenUrl } from "../../api";
import { Modal } from "../modlists/Modal";
import { useErrorToast } from "../../components/Toast";
import { GITHUB_URL } from "./ManagerChangelog";

/** Same links as 2.3's Help menu. */
export const DISCORD_URL = "https://discord.gg/Zhm3QnD2s9";
export const MANAGER_MODDB_URL = "https://mods.vintagestory.at/simplevsmanager";

/** The places to get help (the Discord, the Mod DB page, GitHub) and the log to send along. */
export function HelpDialog({ onClose, onWhatsNew }: { onClose: () => void; onWhatsNew?: () => void }) {
  const openUrl = useOpenUrl();
  const openFolder = useOpenKnownFolder();
  useErrorToast(openUrl.error ?? openFolder.error);
  return (
    <Modal title="Help" onClose={onClose}>
      <div className="help">
        <button type="button" className="link-button" onClick={() => openUrl.mutate(DISCORD_URL)}>Join the Discord community</button>
        <button type="button" className="link-button" onClick={() => openUrl.mutate(MANAGER_MODDB_URL)} title={MANAGER_MODDB_URL}>
          Simple VS Manager on the Mod DB
        </button>
        <button type="button" className="link-button" onClick={() => openUrl.mutate(GITHUB_URL)} title={GITHUB_URL}>
          Source code and releases on GitHub
        </button>
        {onWhatsNew && (
          <button type="button" className="link-button" onClick={onWhatsNew}>
            What's new in this version
          </button>
        )}
        <p className="help-log">Attach today's log when reporting a problem.</p>
        <div className="help-log-actions">
          <button type="button" onClick={() => openFolder.mutate("appLogFile")}>Open today's log</button>
          <button type="button" onClick={() => openFolder.mutate("appLogs")}>Open log folder</button>
        </div>
      </div>
      <details className="help-topics">
        <summary>Profiles, modlists and servers</summary>
        <ul>
          <li>Each profile has its own game folder, data folder and game version.</li>
          <li>Data folder backups include worlds, settings, mods and configs.</li>
          <li>Config file links carry over when you save a modlist. Use Fix missing dependencies in Installed mods after installing from a link.</li>
          <li>Join a server to download its mods into a separate folder. If you launch through a shortcut, select the server in the game's Multiplayer menu.</li>
          <li>For a private server, ask the owner for its address and password. Include the port if it differs from 42420.</li>
          <li>Modlist icons come from Symbols Nerd Font, including Font Awesome Free and Material Design Icons.</li>
        </ul>
      </details>
      <div className="modal-actions">
        <span className="header-spacer" />
        <button type="button" className="primary" onClick={onClose}>Close</button>
      </div>
    </Modal>
  );
}
