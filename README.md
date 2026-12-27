<p>A simple mod manager and launcher for Vintage Story.<strong> Version 3.0 is a full rewrite</strong>: it now runs on Windows, macOS and Linux, starts faster and handles large mod folders without slowing down... hopefully!<br />Let me know if it has any issues or if you are missing a feature from the earlier version.</p>
<h3>Visit the <a href="https://discord.gg/Zhm3QnD2s9"><strong>Discord</strong></a> server to add suggestions, report issues or ask questions</h3>
<p>Suggestions are always welcome, and most of the features below started as one.</p>
<p>&nbsp;</p>
<p><strong>What's new in 3.0</strong></p>
<ul>
<li><strong>Windows</strong>, <strong>macOS</strong> and <strong>Linux</strong> (including the Flatpak version of the game)</li>
<li>No .NET runtime needed and no separate installation required on Windows</li>
<li>Updates itself: when a new version is out you get an "Update and restart" button</li>
<li>Worlds tab: <strong>link a modlist to each world</strong>, and Play switches to the right mods and opens that world</li>
<li>Modlist builder: put together a modlist while browsing the Mod DB, drag and drop to save a modlist without installing anything</li>
<li><strong>"Suggested for you"</strong> in the Mod DB browser, based on which mods other players use together with yours.</li>
<li>Quick switch between modlists, downloaded mods are now permanently stored in a library to make switching lists quick</li>
<li>A <strong>rebuilt config editor</strong> with readable settings, toggles and number fields, so you rarely need to touch the raw file</li>
<li>Redesigned player reports: see at a glance how many players say a mod works, and vote with one click</li>
<li>Presets are gone! Mods that are disabled will not be saved to a modlist</li>
</ul>
<p>&nbsp;</p>
<p><strong>Custom buttons</strong></p>
<p>Click <strong>+</strong> next to the sidebar toggle. Choose a symbol, optional text and an action. For quick access to the current profile’s mods, choose <strong>Open Mods folder</strong>. Right-click a button to edit, move or remove it. Buttons are saved on this device. Actions that work on a selection use the selected items on the relevant page.</p>
<p><strong>Flatpak on Linux</strong></p>
<p>Use <strong>Search again</strong> in Settings after installing Vintage Story. If you have both native and Flatpak versions, select <strong>Use Flatpak</strong> for the desired profile. You can also choose Flatpak when creating a profile. Choose a dedicated data folder for each profile. The manager grants the game access to an external profile folder for that launch only.</p>
<p><strong>Game mod cache</strong></p>
<p>Under Settings → Mod DB and updates, clear extracted mods now or enable automatic cleanup before launch. This removes only <code>Cache/unpack</code> in the active data folder. The game rebuilds it as needed. Automatic cleanup is off by default and skips custom launch shortcuts, which can use a different data folder.</p>
<p><strong>Managing installed mods</strong></p>
<ul>
<li>Enable, disable and delete mods, one at a time or many at once</li>
<li>Update all mods at once or only the ones you pick, with changelogs and a choice of version</li>
<li>Older versions are kept, so going back to the version that worked is easy</li>
<li>Shows missing or broken dependencies, duplicates and mods that failed to load</li>
<li>Columns you can pick, sort and resize, plus small, medium and large rows</li>
<li>Modlist switcher to quickly swap between lists</li>
</ul>
<p>&nbsp;</p>
<p><strong>Mod DB browser</strong></p>
<ul>
<li>Search, sort and filter by category, game version and side</li>
<li>Favourites, and hiding mods you already have</li>
<li>Mod pages with screenshots, description, changelog and all versions</li>
<li>Player reports for the newest release shown right on each mod card</li>
<li>Try "Suggested for you" as sorting to see what mods are usually combined with the mods you have installed or in the Modlist Builder</li>
</ul>
<p>&nbsp;</p>
<p><strong>Modlists (it's basically modpacks but I think list is more fitting)</strong></p>
<ul>
<li>Save your current mods as a modlist, with optional mod versions and config files</li>
<li>Load a modlist and the manager downloads what is missing and enables or disables the rest</li>
<li>Group modlists together, for example a base list plus optional extras</li>
<li>Share modlists online, browse modlists from other players, and follow them to get the author's changes automatically</li>
<li>Export and import as .json or .pdf, or drop a file onto the window to open it</li>
<li>Optional server commands for installing a modlist on a server</li>
</ul>
<p>&nbsp;</p>
<p><strong>Worlds</strong></p>
<ul>
<li>See all your worlds (saved games), and which modlist each one was last played with</li>
<li><strong>Link a world to a modlist</strong>. Play switches your mods to that modlist and opens the world directly</li>
<li>A backup of the world is made before each launch, and the 5 newest are kept. Restoring one keeps the current world, so you can undo it</li>
<li>The last 5 launches of every world are listed, including when some mod versions differed from the modlist</li>
</ul>
<p>&nbsp;</p>
<p><strong>Multiplayer servers</strong></p>
<ul>
<li>Browse the game's public server list: players, game version, play style and the mods each server runs</li>
<li>Filter by your game version, players, mods, password and whitelist, or search for a server or mod</li>
<li><strong>Join with one click</strong>: the game starts and connects straight to the server</li>
<li>Favorites and recently joined servers, and add private servers (like a friend's) by their address, with an optional saved password</li>
<li>See which of a server's mods you already have. The game downloads the rest when you join and keeps them apart from your own mods</li>
</ul>
<p>&nbsp;</p>
<p><strong>Player reports</strong></p>
<ul>
<li>Players report whether a mod version works for them: works fine, some issues, not working, or crashes the game</li>
<li>Problem reports can include a short note about what goes wrong</li>
<li>After a few longer play sessions the manager can ask which of your mods worked, so you can confirm them all at once</li>
</ul>
<p>&nbsp;</p>
<p><strong>Other things it does</strong></p>
<ul>
<li>Launches the game, or an existing shortcut if you prefer</li>
<li>Data folder backups, optionally before every launch, with restore</li>
<li>Game profiles for several Vintage Story installs</li>
<li>Offline mode that keeps the manager away from the internet</li>
<li>Color themes, custom colors coming soon</li>
</ul>
<p>&nbsp;</p>
<p><strong>Coming from 2.x</strong></p>
<ul>
<li>Your settings, saved modlists and published modlists carry over the first time you start 3.0</li>
<li>2.x and 3.0 keep separate settings files, so you can keep both for a while if you want</li>
</ul>
<p>&nbsp;</p>
<p><strong>Good to know</strong></p>
<ul>
<li>It uses the game's own Mods folder and clientsettings.json, so the game and the manager always agree on which mods are on</li>
<li>Mod changes are blocked while the game is running, so nothing gets swapped out mid-session</li>
<li>Modlists only store which mods and versions to use. The manager downloads the mods from the Mod DB, nothing is bundled</li>
<li>Online modlists are tied to the file firebase-auth.json in the manager folder. Keep it if you want to keep editing the lists you published</li>
</ul>
<p>&nbsp;</p>
<p><strong>Troubleshooting</strong></p>
<ul>
<li>Windows may show a SmartScreen warning the first time you start it, because the app is not signed. Choose "More info" and then "Run anyway". On macOS, open it once, then go to System Settings, Privacy &amp; Security and click "Open Anyway"</li>
<li>If something goes wrong, Settings has a button to open the log folder. Sharing the latest log on Discord helps a lot</li>
<li>The source code is on <a href="https://github.com/Interzoneism/SimpleVSManager">GitHub</a></li>
</ul>
