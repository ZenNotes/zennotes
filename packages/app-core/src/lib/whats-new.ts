/**
 * What's New: a window on the first launch after every update, and on demand
 * from the palette ("What’s New in ZenNotes") and `:whatsnew`.
 *
 * The highlights are bundled on purpose (Adib, 2026-10-12): the window works
 * offline and opens at once, and its copy is reviewed in the release PR like
 * the code it describes. Add an entry in the release PR of every release
 * worth announcing. An update across several versions shows each entry in
 * between, newest first; a version without one still opens the window, with
 * the Cloud card and the link to its release notes on the website.
 *
 * Desktop only: the phones announce through their stores, and a self-hosted
 * web app updates with its server.
 */

export type UsageCountEvent = 'install' | 'update'

export interface WhatsNewHighlight {
  title: string
  body: string
  /** A button under the text that tries the thing out on the spot. */
  action?: 'minimal-interface'
}

export interface WhatsNewEntry {
  version: string
  highlights: readonly WhatsNewHighlight[]
}

/** What the window shows. */
export interface WhatsNewView {
  /** The version the window is about: the one just installed. */
  version: string
  entries: WhatsNewEntry[]
  /** The Cloud card, left out for someone already on Cloud. */
  showCloud: boolean
}

/** The ZenNotes Cloud card: a fixture of every What's New, not one release's
 *  news (Adib, 2026-10-12). */
export const CLOUD_ANNOUNCEMENT = {
  title: 'ZenNotes Cloud',
  body: 'Keep your vaults in sync on every device, backed up every day, and publish notes to the web.',
  settingsLabel: 'Set up ZenNotes Cloud',
  link: { label: 'Plans and pricing', url: 'https://zennotes.org/pricing' }
} as const

export const WHATS_NEW: readonly WhatsNewEntry[] = [
  {
    version: '2.105.0',
    highlights: [
      {
        title: 'Your folder stays as it is',
        body: 'Opening a folder no longer adds empty Inbox, Quick Notes, Archive and Trash folders, and no longer moves your loose files into assets. Each folder appears when you first use it.'
      },
      {
        title: 'Tags in every script',
        body: 'Tags in Hindi, Thai and other scripts with vowel signs are no longer cut short.'
      },
      {
        title: 'Rename a tag everywhere',
        body: 'Renaming or deleting a tag now also changes the tags field at the top of your notes, and leaves code blocks alone.'
      }
    ]
  },
  {
    version: '2.104.0',
    highlights: [
      {
        title: 'Assistants know when there is more',
        body: 'When an AI assistant searches your notes and a limit leaves some out, ZenNotes now tells it so, and it can ask for the rest.'
      },
      {
        title: 'Folds stay folded',
        body: 'A list, callout or code block you folded in a longer note stays folded after you restart ZenNotes.'
      },
      {
        title: 'A newer engine',
        body: 'ZenNotes runs on Electron 44, which gets current security updates. On a Mac it needs macOS 13 or newer.'
      }
    ]
  },
  {
    version: '2.103.0',
    highlights: [
      {
        title: 'Rename and delete board columns',
        body: 'Click a column’s name on a database board to rename it, or right-click its header to delete it. Deleting a column keeps its cards.'
      },
      {
        title: 'Tables keep your text',
        body: 'Editing a cell no longer removes text from other rows when a formula in the table contains a vertical bar, or when a row has more cells than the header. What you type is saved while you type.'
      },
      {
        title: 'Keys that look like keys',
        body: 'Write <kbd>Ctrl</kbd> in a note and the preview shows it as a keycap.'
      },
      {
        title: 'PDFs that print whole',
        body: 'Numbered lists keep their numbers, diagrams and cards are no longer cut by a page break, and buttons stay off the page.'
      }
    ]
  },
  {
    version: '2.102.1',
    highlights: [
      {
        title: 'A roomier sidebar in Minimal',
        body: 'The tools for your notes sit in two rows of icons at the top. Your vault’s name moved to the bottom, with its own room, so you can read it and switch vaults even in a narrow sidebar.'
      },
      {
        title: 'Cloud is easier to read',
        body: 'The cloud at the bottom of the Minimal sidebar is larger, and no longer says Set up when you are already signed in. If a vault isn’t in ZenNotes Cloud yet, click it to add the vault.'
      }
    ]
  },
  {
    version: '2.102.0',
    highlights: [
      {
        title: 'A minimal interface',
        body: 'Fewer bars and more room for your notes: one line for your tabs and tools, and everything else tucked away until you need it. It keeps your theme, and you can change it back here or in Settings → Appearance.',
        action: 'minimal-interface'
      },
      {
        title: 'Databases that add up',
        body: 'Format cells and columns, write formulas like =[@Budget]-[@Actual], and show a total under any column. Press = on a cell to start a formula, or use the tools above the table.'
      },
      {
        title: 'Archive a whole folder',
        body: 'Right-click a folder, or press m on it in Vim mode, and choose Move to Archive. Its notes, databases and files go together, and Unarchive puts them all back where they were.'
      }
    ]
  },
  {
    version: '2.101.0',
    highlights: [
      {
        title: 'One line a day',
        body: 'Write one sentence about today, and read back through the years later. Turn it on in Settings → One line a day, then press Space j or click New line on Home. Your lines are plain Markdown in your vault, one note per year.'
      },
      {
        title: 'Settings are easier to find',
        body: 'Vim has its own page, Search moved to Vault, and One line a day, Quick Notes, Atlas and Workflows sit together under Features.'
      },
      {
        title: 'Checklists keep the cursor in its column',
        body: 'Moving up and down a checklist no longer slides the cursor sideways when it sits inside a checkbox. On Linux, the AppImage starts on systems that only have FUSE 3.'
      }
    ]
  },
  {
    version: '2.100.0',
    highlights: [
      {
        title: 'Switch notes while Connections scans',
        body: 'Backlinks appear as you open a note. The search for unlinked mentions runs in small batches, so you can move to another note without waiting for the whole vault.'
      },
      {
        title: 'Find notes and save your place',
        body: 'Search by alias, keep text results beside your note, or save a search, heading or layout in Bookmarks and Layouts. In Settings → Keymap, you can switch to Obsidian shortcuts.'
      },
      {
        title: 'Make the note toolbar yours',
        body: 'In Live Preview, click the table icon to edit Markdown in just this tab. Right-click the note header to choose which buttons appear. You can also run Customize Note Toolbar from the command palette.'
      }
    ]
  },
  {
    version: '2.99.0',
    highlights: [
      {
        title: 'Folds stay folded',
        body: 'Headings and list items you fold in Edit stay folded when you switch notes, close the tab or quit, and are folded again the next time you open the note on this device. A fold whose line was deleted or reworded in the meantime is dropped.'
      },
      {
        title: 'Assistants work with your databases',
        body: 'Over MCP, an assistant can list your databases and read, add, change and delete their records by id. Every value is checked against its field the way the grid does, so a bad one writes nothing, and a record page stays a note unless the assistant asks to trash it.'
      },
      {
        title: 'Reconnecting shows its progress',
        body: 'When ZenNotes reopens a vault on a self-hosted server, it says Connecting to server… while it connects, instead of showing the connection error first. Try again still appears if the connection fails.'
      }
    ]
  },
  {
    version: '2.98.0',
    highlights: [
      {
        title: 'New tasks land where Tasks shows them',
        body: 'With Task folders set, + New task, :newtask and the a key in Vim mode put a new task in the first Task folder when the default tasks location is outside them, so it appears in Tasks at once. A specific folder you chose in Settings is kept, and the notice says when Tasks will not show the task.'
      },
      {
        title: 'Linux keeps running when notifications do not',
        body: 'On Linux, a desktop notification service that never answered froze ZenNotes a few seconds after launch on any day an update was out. ZenNotes now asks the service first and skips the system notification when it stays silent; the update notice in the app still appears.'
      },
      {
        title: 'Links added for you stay plain links',
        body: 'A link that lands in the open note without a paste, from a Web Clipper capture, an Android share, zn append or a sync, no longer opens the Embed, Bookmark or URL menu. Pasting a link still offers it.'
      }
    ]
  },
  {
    version: '2.97.0',
    highlights: [
      {
        title: 'Insert a date from the slash menu',
        body: 'Type /today for today’s date, or /date to pick any day from a calendar. Both insert a plain date like 2026-12-03. The command palette has Insert Today’s Date and Insert Date…, they write into a table cell when one has the cursor, and in Vim mode :today and :date do the same.'
      },
      {
        title: 'Use zn on Windows',
        body: 'Settings, CLI now installs zn on Windows too. It puts zn.exe on your PATH, so a new PowerShell or Command Prompt finds it, and ZenNotes keeps it up to date. The bundled zn is 0.21.0, the first with Windows builds.'
      },
      {
        title: 'Menus stay out of code and math',
        body: 'Typing / or @ in a code block, inline code or a $$ math block no longer opens the insert or date menu, and / in the frontmatter no longer opens it either.'
      }
    ]
  },
  {
    version: '2.96.0',
    highlights: [
      {
        title: 'Connect an AI agent to your vault',
        body: 'Settings, Connectors installs the ZenNotes skills for Claude Code, Codex, Cursor, Gemini CLI, GitHub Copilot, Hermes Agent and OpenCode with one click, and brings them up to date when ZenNotes updates. They teach an agent the vault’s layout, ZenNotes Markdown, tasks, databases, workflows and the zn command line. :connectors opens the page, and MCP is on it too.'
      },
      {
        title: 'Combine conditions in the Tasks filter',
        body: 'Start the filter with where: and every term has to match, as in where: #proj/test is:open due:today. A term can be a word, #tag, note:, due:, priority:, status:, folder:, is: or any @key:value field, and a leading - turns it around. A where: filter saved in zn tui now works here too.'
      },
      {
        title: 'Sync a Cloud vault where there is no app',
        body: 'zn-cloud is a new command line that keeps a ZenNotes Cloud vault in a folder on a server or a cloud machine. Install it with npm install -g zn-cloud, sign in with a code you approve in a browser, and choose there which vaults that machine may sync and whether it may change them.'
      }
    ]
  },
  {
    version: '2.95.0',
    highlights: [
      {
        title: 'Select several tasks and change them at once',
        body: 'In the Tasks list, Cmd/Ctrl-click or Shift-click tasks, use Shift+Up and Down, or Cmd/Ctrl+A for every task the list shows. In Vim mode, V starts a selection that j and k stretch, and x, i, c, @, p and > act on all of it. The selection bar marks them done, gives them a due date, forwards them to a note, and Actions… holds the rest.'
      },
      {
        title: 'Atlas stays quiet when nothing moves',
        body: 'Once the graph settles, Atlas stops redrawing the same picture, and its sky only drifts while the window has focus, so an open Atlas no longer keeps a CPU core busy.'
      },
      {
        title: 'zn 0.20.0',
        body: 'The bundled zn places a task on its planned day in its Tasks list, board and calendars, the same rule as the app, and Plan for… in its task menu sets one.'
      }
    ]
  },
  {
    version: '2.94.0',
    highlights: [
      {
        title: 'Plan a task for a day without moving its deadline',
        body: 'A task can now say which day you will work on it as well as when it is due: add @scheduled:2026-12-02 next to due:, choose Plan for… in a task’s right-click menu, or press p in Vim mode to plan it for today. The task shows on its planned day in Tasks, the board, both calendars and the Timeline, and it only turns late when its due date passes.'
      },
      {
        title: 'Choose how far Indent sections moves in',
        body: 'Settings, Typography, Headings, Indent width sets how many spaces each heading level moves in, from 1 to 8. :indentsections 4 sets it from the editor.'
      },
      {
        title: 'Task block ids stay linked',
        body: 'Setting a due date, priority or first tag on a task that ends in a ^block-id no longer breaks links to it. In the Tasks calendar, [ and ] change the month again.'
      }
    ]
  },
  {
    version: '2.93.0',
    highlights: [
      {
        title: 'Color and font for each heading level',
        body: 'Settings, Typography, Headings gives each level from H1 to H6 its own color (from your theme, or any color you pick) and font, no CSS needed. Color headings by level turns on a preset in one go. They show in the editor, Preview and PDF and Word exports.'
      },
      {
        title: 'Indent sections under their headings',
        body: 'Turn on Indent sections and everything under a heading, lists, tables and embeds included, moves one step in per level, the way the outline draws it. It shows in the editor, Preview and PDF exports, and the note itself stays plain Markdown.'
      },
      {
        title: 'Vim: Enter in visual mode, Ctrl+[ on Linux and Windows',
        body: 'Enter now moves down a line in visual mode and after an operator, as in Vim, and steps over a long wrapped line in one press. On Linux and Windows, Ctrl+[ leaves insert mode instead of dedenting.'
      }
    ]
  },
  {
    version: '2.92.0',
    highlights: [
      {
        title: 'Keep an offline copy of a remote vault',
        body: 'Turn on Keep an offline copy for a saved remote (Settings, Vault, Saved Remote Workspaces, Edit) and its notes open and save on this computer while the server is away. The status bar counts the changes waiting, and they reach the server when it answers. Needs ZenNotes server 2.91.1 or later.'
      },
      {
        title: 'Edits made on both sides merge',
        body: 'When a note changed here and on the server, edits to different lines combine on their own (server 2.92.0 or later); the same lines wait for you in the review Cloud uses, with Space r. Sync Remote Vault Now, Work Offline and Work Online are in the command palette, and Space R syncs with Vim mode on.'
      }
    ]
  },
  {
    version: '2.91.0',
    highlights: [
      {
        title: 'Remote vaults keep your edits through an outage',
        body: 'When your server cannot be reached, a note you edit says Not saved and saves itself once the server is back. If someone changed it on the server meanwhile, their version is kept beside yours as a server copy, and quitting with unsaved notes asks first.'
      },
      {
        title: 'Install for OpenCode keeps your settings',
        body: 'Settings, MCP, Install for OpenCode now changes only the ZenNotes entry in opencode.json, comments and all, and leaves your providers and other settings as they were.'
      }
    ]
  },
  {
    version: '2.90.0',
    highlights: [
      {
        title: 'New notes keep their own date on Windows',
        body: 'A note you delete and make again under the same name now shows the day you made it, not the deleted note’s date. The bundled zn CLI 0.18.1 has the same fix.'
      }
    ]
  },
  {
    version: '2.89.0',
    highlights: [
      {
        title: 'Reach a server behind Cloudflare Access',
        body: 'Connect to Remote Vault can send extra headers with every request, for a server behind an access gateway such as Cloudflare Access. Choose Add extra headers on the Auth Token step, one Name: value per line.'
      }
    ]
  },
  {
    version: '2.88.0',
    highlights: [
      {
        title: 'Drawings stay where you made them',
        body: 'A drawing created at the vault root no longer moves into assets on the next launch. If one went missing, it is in the assets folder: move it back to the vault root.'
      }
    ]
  },
  {
    version: '2.87.0',
    highlights: [
      {
        title: 'PDF links open at their page',
        body: 'A link to a page of a PDF opens there and marks the line it lands on. Copy link at the top of a PDF, or Space P in Vim mode, makes a link to the spot you are reading.'
      },
      {
        title: 'A font size for PDF exports',
        body: 'Settings, Appearance, PDF export: turn on Separate PDF font size to print larger or smaller than the editor.'
      },
      {
        title: 'Drawings in Word exports',
        body: 'Excalidraw drawings embedded in a note now appear in its Word export too.'
      }
    ]
  },
  {
    version: '2.86.0',
    highlights: [
      {
        title: 'Drawings in PDF exports',
        body: 'Excalidraw drawings embedded in a note now appear in its PDF export, wherever they sit in the note.'
      },
      {
        title: 'Tables inside lists',
        body: 'A table in a list item renders in Edit mode, lines up under its bullet, and keeps its indentation when you edit a cell.'
      }
    ]
  },
  {
    version: '2.85.0',
    highlights: [
      {
        title: 'The ZenNotes Web Clipper',
        body: 'Clip a page, a selection or your highlights from Chrome, Edge, Firefox or Safari into a clean Markdown note. The extension hands the note to ZenNotes, with no account and no server in between.'
      },
      {
        title: 'Clip into the note you choose',
        body: 'Start a new note in Clippings or any folder, add to the top or bottom of a note you have, or add to today’s daily note. A note that is open keeps your unsaved typing, and undo takes the clip back out.'
      }
    ]
  },
  {
    version: '2.84.0',
    highlights: [
      {
        title: 'Import from Logseq',
        body: 'Run Import from Logseq… from the palette and pick your graph. Pages become notes, journals become daily notes, and tasks, links and assets come with them.'
      },
      {
        title: 'Reminders see every change',
        body: 'A task written by a script or a sync tool now reminds you on time, even when no Tasks view is open.'
      },
      {
        title: 'Folded headings stay folded',
        body: 'Pasting, pressing Enter or Vim’s o and p below a folded heading puts the new lines under its section, and the fold stays where it was.'
      }
    ]
  },
  {
    version: '2.83.0',
    highlights: [
      {
        title: 'Import from Notion and Obsidian',
        body: 'Sign in with Notion and pick your pages, or point at an Obsidian vault. Run Import Notes from the palette, or choose it during setup. Your notes stay plain Markdown files.'
      },
      {
        title: 'Open a vault in your file manager',
        body: 'Space F opens the current vault’s folder. In the vault switcher, Shift+Enter or the row’s button opens any of them.'
      },
      {
        title: 'Kanban columns can have a color',
        body: 'Press C on a column in New Kanban, or use its menu, to pick from your theme’s palette.'
      },
      {
        title: 'The Delete key moves a note to the Trash',
        body: 'With the sidebar focused, Delete asks first, then moves the note or your whole selection, Vim mode on or off.'
      },
      {
        title: 'Vaults on network folders keep up',
        body: 'On a Windows network share or mapped drive, new notes now appear on their own, and within moments of switching back to the window.'
      },
      {
        title: 'Assistants can work with attachments',
        body: 'Connected assistants can read, upload, rename and move attachments, and notes that link to a file follow it. A self-hosted server can also offer them a built-in /mcp endpoint.'
      },
      {
        title: 'Safer assistant access',
        body: 'Path limits for assistants now hold on vaults with linked files and folders, and a server that changes vault stops calls instead of writing to the wrong one. If you use zn or path limits with a server, update it to 2.82.1 or later.'
      }
    ]
  },
  {
    version: '2.81.1',
    highlights: [
      {
        title: 'Databases in a narrow pane',
        body: '+ Row and the header menu stay on screen, and a Table with a long name opens at its first column. On a touch screen, a row no longer hides the end of its name behind Open.'
      }
    ]
  },
  {
    version: '2.81.0',
    highlights: [
      {
        title: 'Recurring tasks and reminders',
        body: 'Add @repeat:weekly to a task and checking it off brings the next one back, subtasks and all. @remind:1d sends a desktop reminder. r and R in Tasks.'
      },
      {
        title: 'A Kanban board for any folder',
        body: 'Right-click a folder and choose New Kanban: a board of its own with To do, Doing and Done. Space k in Vim mode.'
      },
      {
        title: 'Colors for Kanban columns',
        body: 'Give a column a color from its menu, or C in Vim mode, drawn in your theme’s own shade.'
      },
      {
        title: 'Pick folders, don’t type them',
        body: 'Every Settings field that names a folder lists your vault’s folders as you type.'
      },
      {
        title: 'Lists keep their bullets together',
        body: 'Enter opens the next bullet right below, even after a blank line between the first two.'
      },
      {
        title: 'zn’s settings stay put',
        body: 'Saving settings no longer drops what only zn uses from config.toml. The bundled zn is 0.14.0.'
      }
    ]
  },
  {
    version: '2.80.1',
    highlights: [
      {
        title: 'No white square in dark themes',
        body: 'Where a view scrolls both ways, like the board with lanes or a wide database, the corner between its scrollbars no longer shows a white square.'
      }
    ]
  },
  {
    version: '2.80.0',
    highlights: [
      {
        title: 'Swimlanes on the board',
        body: 'Split the Kanban board into rows by priority, folder, tag or any @field, from the View menu. Drag a card to another lane to change that field. S in Vim mode.'
      },
      {
        title: 'Subtasks fold into their card',
        body: 'A task’s indented subtasks sit inside its Kanban card, with a progress bar. Check them off from the card; Tab steps onto them.'
      },
      {
        title: 'WIP limits',
        body: 'Give a Kanban column a limit from its menu, or W in Vim mode. Past the limit, the column turns red.'
      },
      {
        title: 'Quieter Tasks views',
        body: 'Empty - [ ] placeholders stay out of the Tasks views, the Calendar and Timeline panels and the home view. Options live in one View menu, and Keys lists the shortcuts.'
      },
      {
        title: 'A template folder',
        body: 'Keep templates as notes in a folder of your vault, the way Obsidian does: Settings, Templates. Their checkboxes stay out of Tasks.'
      },
      {
        title: 'Share part of a vault with an assistant',
        body: 'Launch MCP with --allow-path, --deny-path or --read-only and it sees only what you share. The bundled zn is 0.13.1.'
      },
      {
        title: 'Cloud keeps syncing past a file it refuses',
        body: 'One file Cloud won’t take stays on this device while the rest syncs, and Settings, Cloud says what to do with it.'
      }
    ]
  },
  {
    version: '2.79.0',
    highlights: [
      {
        title: 'A timeline of what’s due',
        body: 'The Timeline panel lays every open task with a date down one line: overdue work in red, today, then each day that has work. Tag a task #milestone to mark it with a diamond. Mod+7, or Space n in Vim mode.'
      },
      {
        title: 'Any command can take a key',
        body: 'Every command in the palette can be given a key of its own, a leader sequence in Vim mode included. Highlight one and press Alt+Enter, or use the Commands group in Settings, Keymap.'
      },
      {
        title: 'Share to ZenNotes on macOS',
        body: 'Choose Share, ZenNotes in Safari or any app to save a page or the text you selected as a note. Each vault picks where shares land.'
      },
      {
        title: 'Unsplash covers with your own key',
        body: 'Add your Unsplash Access Key in Settings to search millions of photos for a note’s cover. Searches go straight from your computer to Unsplash, and the photo is credited to its photographer.'
      },
      {
        title: 'A folder as a Gallery',
        body: 'Open as Gallery on a folder shows its notes as cards by their covers, a letter for a note without one. Sort them, include subfolders, filter by title. Open Folder Gallery in the palette, :gallery, or Space G in Vim mode.'
      },
      {
        title: 'Callouts and code languages from a menu',
        body: 'Right-click lines to turn them into a callout, or a callout to change its type. A code block’s label now picks its language, and a block without one shows a detected language until you choose it.'
      },
      {
        title: 'Database views that show just what you need',
        body: 'Each table view keeps its own columns: the Columns button hides the rest of a wide CSV. The + makes new table views and copies, and Show only these in this view keeps the rows you selected.'
      }
    ]
  },
  {
    version: '2.78.0',
    highlights: [
      {
        title: 'Give a note a cover',
        body: 'A wide image across the top of a note, the way Notion draws one. Add Cover in the command palette, or Space l c in Vim mode, opens the picker: gradients, public-domain photos, your own images or a link. Hover it to reposition or remove it.'
      },
      {
        title: 'Covers stay plain Markdown',
        body: 'A cover is saved as banner frontmatter, the key Obsidian’s banner plugins read, and its image is an ordinary file in your assets folder. Published notes and Quick Look show it too.'
      },
      {
        title: 'Math in diagram labels',
        body: 'Mermaid labels typeset $$ math, as on mermaid.live and GitHub, and text on a node’s own fill picks dark or light to stay readable in every theme.'
      },
      {
        title: 'LaTeX in the terminal',
        body: 'The bundled zn is 0.12.2: with math set to latex, its preview draws display math and TikZ through the TeX on your computer.'
      }
    ]
  },
  {
    version: '2.77.0',
    highlights: [
      {
        title: 'Links to notes you haven’t written yet',
        body: 'Unresolved Links lists every [[link]] in your vault that points at no note, most linked first, with the lines that link to it. Open it from the command palette, or with Space u in Vim mode.'
      },
      {
        title: 'Edit a linked note in place',
        body: 'Rest the pointer on a link and its note opens in a popover over yours: type, then Escape. A link to a missing note offers to create it right there. K in Vim mode, Shift+Cmd+K without.'
      },
      {
        title: 'Tags find the idea, not just the note',
        body: 'The Tags view lists the tagged blocks inside each note: a list item, a paragraph, or a whole section under a tagged heading. In Search notes, #idea does the same, and Enter jumps to the line.'
      },
      {
        title: 'Steadier on slow networks',
        body: 'ZenNotes Cloud retries a stalled request after 30 seconds instead of waiting five minutes, and a conflict review opens at once, even while a sync is running.'
      }
    ]
  },
  {
    version: '2.76.0',
    highlights: [
      {
        title: 'Any due date, two clicks away',
        body: 'Right-click a task in the Tasks list, on the board or in the calendar and pick Choose a date… for a month calendar: a click on a day sets it. In Vim mode, @ opens it on the selected task.'
      },
      {
        title: 'No due date has its own place',
        body: 'A task without a due date now waits under No due date, after Upcoming, instead of in Today. The Status board has the same column, and dropping a card there clears its date.'
      },
      {
        title: 'Tasks by priority',
        body: 'The Tasks list’s new Order menu puts high priority first inside each group, still grouped by date (s in Vim mode, or :order priority). Note order brings back your notes’ line order.'
      },
      {
        title: 'Cloud conflicts settle cleanly',
        body: 'Choosing the other device’s version no longer removes a note this device kept, and when a file already holds its place, that file moves beside it under the next free name.'
      }
    ]
  },
  {
    version: '2.75.0',
    highlights: [
      {
        title: 'Same name, different folder',
        body: 'Search notes (Cmd+P on macOS, Ctrl+P elsewhere) now shows the folder each result lives in, so notes that share a name are easy to tell apart. A long folder keeps its end in view.'
      },
      {
        title: 'Links in table cells',
        body: 'Type [[ in a table cell in Edit mode and the same note picker as in a paragraph opens: arrows or Ctrl+N and Ctrl+P to move, Enter to insert, | to add display text.'
      },
      {
        title: 'Deep notes keep their title',
        body: 'In a narrow pane, a note several folders deep now gives up its outer folders before its title, and renaming it shows the whole name from the start.'
      }
    ]
  },
  {
    version: '2.74.0',
    highlights: [
      {
        title: 'Every record, ready to link',
        body: 'Choose Create pages for all records in a database’s ⋯ menu, or press O in the grid with Vim on, to give every record its page at once, so each one can be linked. A page file already in the folder is linked, not copied.'
      },
      {
        title: 'Next and previous tab',
        body: 'Ctrl+PageDown and Ctrl+PageUp (Cmd+Option+Right and Left on macOS) step through your open tabs, with Vim on or off. Next Tab and Previous Tab are in the command palette too.'
      },
      {
        title: 'Plan days ahead',
        body: 'Follow a link like [[2026-11-03]] to a day with no note and it becomes that day’s daily note, from your template. Hover a day in the calendar to read its note without opening it.'
      }
    ]
  },
  {
    version: '2.73.0',
    highlights: [
      {
        title: 'Move the window without a title bar',
        body: 'With Window title bar turned off under Settings → Appearance → Chrome, drag blank space in the tab strip to move the window, as you would a title bar, even with the sidebar closed. The browser app gets the same switch, called Title bar.'
      },
      {
        title: 'Settings in a narrow window',
        body: 'Text fields, choices, font pickers, sliders and key bindings in Settings move under their label when the window or tablet is narrow, instead of squeezing the label into a column of single words.'
      },
      {
        title: 'Vim o and O in quotes',
        body: 'With Vim on, o and O on a line inside a quote or callout open the new line inside it, with the same quote marker and list marker Enter would give.'
      }
    ]
  },
  {
    version: '2.72.0',
    highlights: [
      {
        title: 'Task folders',
        body: 'Choose where tasks live: right-click a folder and pick Use as Task Folder, and only the notes in your Task folders feed Tasks, the boards and the calendars. Every other checkbox stays a plain checkbox. Both folder lists are under Settings → Tasks → Checklists.'
      },
      {
        title: 'Cloud errors you can act on',
        body: 'When Cloud has a problem, it now says what happened, whether it was on Cloud’s side or yours, and what to do. The technical line is under Details in Settings → Cloud, with Copy details and Report an Issue.'
      },
      {
        title: 'Back after months away',
        body: 'A device that last synced longer ago than Cloud keeps its change log now catches up by itself, keeping the edits you made while it was away and asking about anything changed on both sides.'
      },
      {
        title: 'Pickers and callouts',
        body: 'The sidebar’s icon and color pickers move with the arrow keys, and h j k l with Vim on. A math or code block you open inside a callout keeps every line in the callout.'
      }
    ]
  },
  {
    version: '2.71.0',
    highlights: [
      {
        title: 'Diagrams in your theme',
        body: 'Mermaid diagrams now draw with Pele, about 50 times faster and in your theme’s colours, from the same fences. With live preview on they draw right in the editor, and switching themes repaints them at once.'
      },
      {
        title: 'D2 diagrams',
        body: 'A d2 fence draws a D2 diagram: boxes inside boxes, labelled connections, data models and sequence diagrams, in your theme. The tour note 05c D2 Diagrams has examples to try.'
      },
      {
        title: 'Keep running in the tray',
        body: 'Turn it on in Settings → Appearance → Window, and closing the last window hides it instead of quitting: Cloud keeps syncing and the Quick capture hotkey keeps working. The tray icon brings the window back.'
      },
      {
        title: 'A fresh demo tour',
        body: 'Generate Demo Tour Notes now writes 22 notes, with new ones on task boards, templates, drawings and databases, workflows, and Cloud and the CLI. Regenerate it from the command palette to see what ZenNotes does today.'
      }
    ]
  },
  {
    version: '2.70.0',
    highlights: [
      {
        title: 'React to task changes',
        body: 'The zn CLI that ZenNotes bundles on macOS and Linux is now 0.8.0. Its zn task watch prints a line each time a task’s status changes, so a script can act the moment a card moves to another column.'
      },
      {
        title: 'Assistants see the column',
        body: 'Through MCP, list_tasks now gives each task’s status: the column it sits in when the Kanban board is grouped by Custom status.'
      },
      {
        title: 'Quick capture with Vim',
        body: 'The Quick capture window’s shortcuts now work while Vim is in normal mode: Ctrl+P and Ctrl+N everywhere, and Ctrl+W on Linux and Windows. Its note picker shows each note’s name first and keeps the selection in view.'
      },
      {
        title: 'Ctrl+P in Search Notes',
        body: 'On Linux and Windows, Ctrl+P in Search Notes moves the selection up, as in every other list, instead of closing it. Escape closes it.'
      }
    ]
  },
  {
    version: '2.69.1',
    highlights: [
      {
        title: 'Renames on Windows',
        body: 'Renaming a note or an attachment to a name another one already has now always stops and says so on Windows, instead of sometimes replacing the other file.'
      }
    ]
  },
  {
    version: '2.69.0',
    highlights: [
      {
        title: 'Assistants reach your server',
        body: 'Settings → MCP → Server token lets Claude, Codex and other assistants use a ZenNotes Server that needs a token, with no terminal step.'
      },
      {
        title: 'Which Claude, which tab',
        body: 'The MCP integrations say which part of the Claude app they reach: its Code tab uses the Claude Code entry.'
      },
      {
        title: 'Setup for a server vault',
        body: 'Connecting to a ZenNotes Server during setup skips the layout step: the server’s vault already has one.'
      },
      {
        title: 'Clearer keys for a new note',
        body: 'The New note form in search names the keys that work in the field you are in.'
      },
      {
        title: 'Encrypted vaults say so',
        body: 'A Cloud vault that another device encrypted end to end reads as encrypted, not deleted.'
      }
    ]
  },
  {
    version: '2.68.0',
    highlights: [
      {
        title: 'Review an assistant’s edits',
        body: 'When Claude Code, Codex or another assistant changes a note through MCP, review each change in the note itself and keep or undo it.'
      },
      {
        title: 'Windows on ARM',
        body: 'A native build for Snapdragon and other ARM PCs, so ZenNotes no longer runs through emulation there.'
      },
      {
        title: 'Links on Windows',
        body: 'zennotes:// links open ZenNotes on Windows, and connecting ZenNotes Cloud finishes there.'
      },
      {
        title: 'Headings stay headings',
        body: 'Tab no longer turns a heading into a code block.'
      },
      {
        title: 'Table widths in Preview',
        body: 'Column widths you set in the editor carry into Preview, and a wide table scrolls instead of squeezing its columns.'
      }
    ]
  }
]

/** The version's entry on the website's releases page (an anchor per release). */
export const RELEASE_NOTES_URL = (version: string): string => `https://zennotes.org/releases#v${version}`

/** Dotted numeric parts compared left to right; a prerelease suffix
 *  (`2.68.0-beta.1`) sorts below its release. */
export function compareVersions(a: string, b: string): number {
  const split = (v: string): { parts: number[]; pre: string } => {
    const [core, ...rest] = v.replace(/^v/, '').split('-')
    return { parts: core.split('.').map((p) => Number.parseInt(p, 10) || 0), pre: rest.join('-') }
  }
  const x = split(a)
  const y = split(b)
  for (let i = 0; i < Math.max(x.parts.length, y.parts.length); i += 1) {
    const d = (x.parts[i] ?? 0) - (y.parts[i] ?? 0)
    if (d !== 0) return d < 0 ? -1 : 1
  }
  if (x.pre === y.pre) return 0
  if (!x.pre) return 1
  if (!y.pre) return -1
  return x.pre < y.pre ? -1 : 1
}

/** The entries newer than `after` (all when null) up to `current`, newest first. */
export function whatsNewBetween(
  after: string | null,
  current: string,
  entries: readonly WhatsNewEntry[] = WHATS_NEW
): WhatsNewEntry[] {
  return entries
    .filter(
      (e) =>
        compareVersions(e.version, current) <= 0 &&
        (after === null || compareVersions(e.version, after) > 0)
    )
    .sort((a, b) => compareVersions(b.version, a.version))
}

/**
 * What the first launch of `current` does. `updated` opens the window. A fresh
 * install sees nothing (the onboarding is its welcome) but records the
 * version. A returning user who has never seen the window, because they come
 * from a version without it, gets every entry up to `current`; otherwise the
 * entries since the version they last saw. A downgrade shows nothing and
 * records the version, so the way back up opens the window again.
 *
 * `count` is the event for the anonymous usage count (Settings > About): once
 * per fresh install, once per update, nothing for a relaunch or a downgrade.
 */
export function whatsNewAtLaunch(input: {
  lastSeen: string | null
  current: string
  returningUser: boolean
  entries?: readonly WhatsNewEntry[]
}): { updated: boolean; entries: WhatsNewEntry[]; record: boolean; count: UsageCountEvent | null } {
  const { lastSeen, current, returningUser, entries = WHATS_NEW } = input
  const none = { updated: false, entries: [] as WhatsNewEntry[] }
  if (lastSeen !== null && compareVersions(lastSeen, current) === 0) return { ...none, record: false, count: null }
  if (lastSeen === null && !returningUser) return { ...none, record: true, count: 'install' }
  if (lastSeen !== null && compareVersions(lastSeen, current) > 0) return { ...none, record: true, count: null }
  return { updated: true, entries: whatsNewBetween(lastSeen, current, entries), record: true, count: 'update' }
}

/** The palette's entries: this version's, or the newest at or below it, or
 *  (a development build ahead of its notes) the newest there is. */
export function whatsNewOnDemand(current: string, entries: readonly WhatsNewEntry[] = WHATS_NEW): WhatsNewEntry[] {
  const upToNow = whatsNewBetween(null, current, entries)
  if (upToNow.length) return upToNow.slice(0, 1)
  const newest = [...entries].sort((a, b) => compareVersions(b.version, a.version))[0]
  return newest ? [newest] : []
}
