import { describe, expect, it } from 'vitest'
import type { NoteMeta, VaultSettings } from '@shared/ipc'
import {
  assetBelongsToFolderView,
  assetFolderSubpath,
  classifyDateNote,
  dailyNoteLocationForDate,
  dateNoteForTitle,
  dateNoteFolderMayBelongToDatePattern,
  dateNoteDirectoryDisplayLabel,
  favoriteFolderKey,
  folderForVaultRelativePath,
  isCalendarToggleAvailable,
  isFavoriteFolderKey,
  noteFolderLabel,
  noteFolderSubpath,
  normalizeVaultSettings,
  reservedCreateFolderTop,
  resolveCreateLocation,
  resolveNewTaskLocation,
  specificFolderDestination,
  parseFavoriteFolderKey,
  removeFavoritesForFolder,
  resolveFavoriteItems,
  rewriteFavoriteNotePath,
  rewriteFavoritesForFolderRename,
  toggleFavorite,
  weeklyNoteLocationForDate,
  monthlyNoteLocationForDate,
  sidebarRevealTarget
} from './vault-layout'

function note(path: string, title: string): NoteMeta {
  return {
    path,
    title,
    folder: 'inbox',
    siblingOrder: 0,
    createdAt: 0,
    updatedAt: 0,
    size: 0,
    tags: [],
    wikilinks: [],
    assetEmbeds: [],
    hasAttachments: false,
    excerpt: ''
  }
}

function settings(dailyDirectory: string, weeklyDirectory: string): VaultSettings {
  return {
    primaryNotesLocation: 'inbox',
    dailyNotes: { enabled: true, directory: dailyDirectory },
    weeklyNotes: { enabled: true, directory: weeklyDirectory },
    monthlyNotes: { enabled: false, directory: 'Monthly Notes' },
    folderIcons: {},
    folderColors: {},
    favorites: []
  }
}

describe('classifyDateNote', () => {
  it('recognizes daily notes when the configured directory includes the primary inbox prefix', () => {
    const info = classifyDateNote(
      note('inbox/Journal/2026-06-12.md', '2026-06-12'),
      settings('inbox/Journal', 'Weekly Notes')
    )

    expect(info).toMatchObject({ kind: 'daily' })
    expect(info?.date).toEqual(new Date(2026, 5, 12))
  })

  it('recognizes weekly notes when the configured directory includes the primary inbox prefix', () => {
    const info = classifyDateNote(
      note('inbox/Weeks/2026-W24.md', '2026-W24'),
      settings('Daily Notes', 'inbox/Weeks')
    )

    expect(info).toMatchObject({ kind: 'weekly' })
    expect(info?.date).toEqual(new Date(2026, 5, 8))
  })

  it('recognizes weekly notes created from date-based directory and title patterns', () => {
    const info = classifyDateNote(
      note('inbox/2026/06-Jun/2026-W24-Mon.md', '2026-W24-Mon'),
      {
        primaryNotesLocation: 'inbox',
        dailyNotes: { enabled: false, directory: 'Daily Notes' },
        weeklyNotes: {
          enabled: true,
          directory: 'yyyy/MM-MMM',
          titlePattern: "yyyy-'W'ww-EEE",
          locale: 'en-US'
        },
        monthlyNotes: { enabled: false, directory: 'Monthly Notes' },
        folderIcons: {},
        folderColors: {},
        favorites: []
      } as VaultSettings
    )

    expect(info).toMatchObject({ kind: 'weekly' })
    expect(info?.date).toEqual(new Date(2026, 5, 8))
  })

  it('recognizes daily notes created from date-based directory and title patterns', () => {
    const info = classifyDateNote(
      note('inbox/2026/06-Jun/2026-06-09-Tue.md', '2026-06-09-Tue'),
      {
        primaryNotesLocation: 'inbox',
        dailyNotes: {
          enabled: true,
          directory: 'yyyy/MM-MMM',
          titlePattern: 'yyyy-MM-dd-EEE',
          locale: 'en-US'
        },
        weeklyNotes: { enabled: false, directory: 'Weekly Notes' },
        monthlyNotes: { enabled: false, directory: 'Monthly Notes' },
        folderIcons: {},
        folderColors: {},
        favorites: []
      } as VaultSettings
    )

    expect(info).toMatchObject({ kind: 'daily' })
    expect(info?.date).toEqual(new Date(2026, 5, 9))
  })

  it('keeps existing lowercase daily directories literal', () => {
    const date = new Date(2026, 5, 9)
    const vaultSettings = settings('daily', 'Weekly Notes')

    expect(dailyNoteLocationForDate(date, vaultSettings)).toEqual({
      subpath: 'daily',
      title: '2026-06-09'
    })

    const info = classifyDateNote(note('inbox/daily/2026-06-09.md', '2026-06-09'), vaultSettings)

    expect(info).toMatchObject({ kind: 'daily' })
    expect(info?.date).toEqual(date)
  })

  it('renders daily note locations from date-based directory and title patterns', () => {
    const location = dailyNoteLocationForDate(new Date(2026, 5, 9), {
      primaryNotesLocation: 'inbox',
      dailyNotes: {
        enabled: true,
        directory: 'yyyy/MM-MMM',
        titlePattern: 'yyyy-MM-dd-EEE',
        locale: 'en-US'
      },
      weeklyNotes: { enabled: false, directory: 'Weekly Notes' },
      monthlyNotes: { enabled: false, directory: 'Monthly Notes' },
      folderIcons: {},
      folderColors: {},
      favorites: []
    } as VaultSettings)

    expect(location).toEqual({
      subpath: '2026/06-Jun',
      title: '2026-06-09-Tue'
    })
  })

  it('supports month-only daily directory patterns when the title supplies the date', () => {
    const vaultSettings = {
      primaryNotesLocation: 'inbox',
      dailyNotes: {
        enabled: true,
        directory: 'MM-MMM',
        titlePattern: 'yyyy-MM-dd',
        locale: 'en-US'
      },
      weeklyNotes: { enabled: false, directory: 'Weekly Notes' },
      monthlyNotes: { enabled: false, directory: 'Monthly Notes' },
      folderIcons: {},
      folderColors: {},
      favorites: []
    } as VaultSettings

    expect(dailyNoteLocationForDate(new Date(2026, 5, 9), vaultSettings)).toEqual({
      subpath: '06-Jun',
      title: '2026-06-09'
    })

    const info = classifyDateNote(
      note('inbox/06-Jun/2026-06-09.md', '2026-06-09'),
      vaultSettings
    )

    expect(info).toMatchObject({ kind: 'daily' })
    expect(info?.date).toEqual(new Date(2026, 5, 9))
  })

  it('renders quoted literals inside daily directory patterns', () => {
    const location = dailyNoteLocationForDate(new Date(2026, 5, 9), {
      primaryNotesLocation: 'inbox',
      dailyNotes: {
        enabled: true,
        directory: "'Daily Notes'/yyyy/MM-MMM",
        titlePattern: 'yyyy-MM-dd-EEE',
        locale: 'en-US'
      },
      weeklyNotes: { enabled: false, directory: 'Weekly Notes' },
      monthlyNotes: { enabled: false, directory: 'Monthly Notes' },
      folderIcons: {},
      folderColors: {},
      favorites: []
    } as VaultSettings)

    expect(location).toEqual({
      subpath: 'Daily Notes/2026/06-Jun',
      title: '2026-06-09-Tue'
    })
  })

  it('renders weekly note locations from date-based directory and title patterns', () => {
    const location = weeklyNoteLocationForDate(new Date(2026, 5, 9), {
      primaryNotesLocation: 'inbox',
      dailyNotes: { enabled: false, directory: 'Daily Notes' },
      weeklyNotes: {
        enabled: true,
        directory: "'Weekly Notes'/yyyy/MM-MMM",
        titlePattern: "yyyy-'W'ww-EEE",
        locale: 'en-US'
      },
      monthlyNotes: { enabled: false, directory: 'Monthly Notes' },
      folderIcons: {},
      folderColors: {},
      favorites: []
    } as VaultSettings)

    expect(location).toEqual({
      subpath: 'Weekly Notes/2026/06-Jun',
      title: '2026-W24-Mon'
    })
  })

  it('renders monthly note locations anchored to the first of the month', () => {
    const location = monthlyNoteLocationForDate(new Date(2026, 6, 21), {
      primaryNotesLocation: 'inbox',
      dailyNotes: { enabled: false, directory: 'Daily Notes' },
      weeklyNotes: { enabled: false, directory: 'Weekly Notes' },
      monthlyNotes: {
        enabled: true,
        directory: 'Monthly Notes',
        titlePattern: 'yyyy-MM',
        locale: 'en-US'
      },
      folderIcons: {},
      folderColors: {},
      favorites: []
    } as VaultSettings)

    expect(location).toEqual({ subpath: 'Monthly Notes', title: '2026-07' })
  })

  it('renders monthly note locations from date-based directory and title patterns', () => {
    const location = monthlyNoteLocationForDate(new Date(2026, 6, 21), {
      primaryNotesLocation: 'inbox',
      dailyNotes: { enabled: false, directory: 'Daily Notes' },
      weeklyNotes: { enabled: false, directory: 'Weekly Notes' },
      monthlyNotes: {
        enabled: true,
        directory: 'yyyy/MM-MMM',
        titlePattern: "yyyy-'M'MM",
        locale: 'en-US'
      },
      folderIcons: {},
      folderColors: {},
      favorites: []
    } as VaultSettings)

    expect(location).toEqual({ subpath: '2026/07-Jul', title: '2026-M07' })
  })

  it('classifies a monthly note by its month pattern and only inside its folder', () => {
    const settings = {
      primaryNotesLocation: 'inbox',
      dailyNotes: { enabled: false, directory: 'Daily Notes' },
      weeklyNotes: { enabled: false, directory: 'Weekly Notes' },
      monthlyNotes: {
        enabled: true,
        directory: 'Monthly Notes',
        titlePattern: 'yyyy-MM',
        locale: 'system'
      },
      folderIcons: {},
      folderColors: {},
      favorites: []
    } as VaultSettings

    const info = classifyDateNote(note('inbox/Monthly Notes/2026-07.md', '2026-07'), settings)
    expect(info).toMatchObject({ kind: 'monthly' })
    expect(info?.date).toEqual(new Date(2026, 6, 1))

    expect(classifyDateNote(note('inbox/Random/2026-07.md', '2026-07'), settings)).toBeNull()
  })

  it('uses the ISO week-year for weekly pattern years', () => {
    const location = weeklyNoteLocationForDate(new Date(2021, 0, 1), {
      primaryNotesLocation: 'inbox',
      dailyNotes: { enabled: false, directory: 'Daily Notes' },
      weeklyNotes: {
        enabled: true,
        directory: 'yyyy',
        titlePattern: "yyyy-'W'ww",
        locale: 'en-US'
      },
      monthlyNotes: { enabled: false, directory: 'Monthly Notes' },
      folderIcons: {},
      folderColors: {},
      favorites: []
    } as VaultSettings)

    expect(location).toEqual({
      subpath: '2020',
      title: '2020-W53'
    })
  })

  it('supports ISO week-only weekly directory patterns', () => {
    const location = weeklyNoteLocationForDate(new Date(2026, 5, 9), {
      primaryNotesLocation: 'inbox',
      dailyNotes: { enabled: false, directory: 'Daily Notes' },
      weeklyNotes: {
        enabled: true,
        directory: 'ww',
        titlePattern: "yyyy-'W'ww",
        locale: 'en-US'
      },
      monthlyNotes: { enabled: false, directory: 'Monthly Notes' },
      folderIcons: {},
      folderColors: {},
      favorites: []
    } as VaultSettings)

    expect(location).toEqual({
      subpath: '24',
      title: '2026-W24'
    })
  })

  it('keeps existing lowercase weekly directories literal', () => {
    const vaultSettings = {
      primaryNotesLocation: 'inbox',
      dailyNotes: { enabled: false, directory: 'Daily Notes' },
      weeklyNotes: {
        enabled: true,
        directory: 'week',
        titlePattern: "yyyy-'W'ww",
        locale: 'en-US'
      },
      monthlyNotes: { enabled: false, directory: 'Monthly Notes' },
      folderIcons: {},
      folderColors: {},
      favorites: []
    } as VaultSettings

    expect(weeklyNoteLocationForDate(new Date(2026, 5, 9), vaultSettings)).toEqual({
      subpath: 'week',
      title: '2026-W24'
    })

    const info = classifyDateNote(note('inbox/week/2026-W24.md', '2026-W24'), vaultSettings)

    expect(info).toMatchObject({ kind: 'weekly' })
    expect(info?.date).toEqual(new Date(2026, 5, 8))
  })

  it('recognizes a daily note whose title encodes the day via ISO week and weekday', () => {
    // The title carries no day-of-month token; the day is implied by the ISO
    // week (`ww`) plus the weekday name (`EEE`). 2026-W24-Fri is Fri Jun 12.
    const vaultSettings = {
      primaryNotesLocation: 'inbox',
      dailyNotes: {
        enabled: true,
        directory: 'yyyy/MM-MMM',
        titlePattern: "yyyy-'W'ww-EEE",
        locale: 'en-US'
      },
      weeklyNotes: { enabled: false, directory: 'Weekly Notes' },
      monthlyNotes: { enabled: false, directory: 'Monthly Notes' },
      folderIcons: {},
      folderColors: {},
      favorites: []
    } as VaultSettings

    const info = classifyDateNote(
      note('inbox/2026/06-Jun/2026-W24-Fri.md', '2026-W24-Fri'),
      vaultSettings
    )

    expect(info).toMatchObject({ kind: 'daily' })
    expect(info?.date).toEqual(new Date(2026, 5, 12))
  })

  it('recognizes a daily note when the year comes only from the directory', () => {
    const vaultSettings = {
      primaryNotesLocation: 'inbox',
      dailyNotes: {
        enabled: true,
        directory: 'yyyy',
        titlePattern: 'MM-dd',
        locale: 'en-US'
      },
      weeklyNotes: { enabled: false, directory: 'Weekly Notes' },
      monthlyNotes: { enabled: false, directory: 'Monthly Notes' },
      folderIcons: {},
      folderColors: {},
      favorites: []
    } as VaultSettings

    const info = classifyDateNote(note('inbox/2026/06-09.md', '06-09'), vaultSettings)

    expect(info).toMatchObject({ kind: 'daily' })
    expect(info?.date).toEqual(new Date(2026, 5, 9))
  })

  it('does not classify a note whose directory and title disagree on the date', () => {
    const vaultSettings = {
      primaryNotesLocation: 'inbox',
      dailyNotes: {
        enabled: true,
        directory: 'yyyy/MM-MMM',
        titlePattern: "yyyy-'W'ww-EEE",
        locale: 'en-US'
      },
      weeklyNotes: { enabled: false, directory: 'Weekly Notes' },
      monthlyNotes: { enabled: false, directory: 'Monthly Notes' },
      folderIcons: {},
      folderColors: {},
      favorites: []
    } as VaultSettings

    // ISO week 24 falls entirely in June, so a July folder cannot round-trip.
    const info = classifyDateNote(
      note('inbox/2026/07-Jul/2026-W24-Fri.md', '2026-W24-Fri'),
      vaultSettings
    )

    expect(info).toBeNull()
  })

  it('recognizes daily notes from legacy patterns after the active pattern changes', () => {
    const vaultSettings = {
      primaryNotesLocation: 'inbox',
      dailyNotes: {
        enabled: true,
        directory: 'yyyy/MM-MMM',
        titlePattern: 'yyyy-MM-dd-EEE',
        locale: 'en-US',
        legacyPatterns: [
          { directory: 'Daily Notes', titlePattern: 'yyyy-MM-dd', locale: 'en-US' }
        ]
      },
      weeklyNotes: { enabled: false, directory: 'Weekly Notes' },
      monthlyNotes: { enabled: false, directory: 'Monthly Notes' },
      folderIcons: {},
      folderColors: {},
      favorites: []
    } as VaultSettings

    const info = classifyDateNote(
      note('inbox/Daily Notes/2026-06-12.md', '2026-06-12'),
      vaultSettings
    )

    expect(info).toMatchObject({ kind: 'daily' })
    expect(info?.date).toEqual(new Date(2026, 5, 12))
  })

  it('recognizes weekly notes from legacy patterns after the active pattern changes', () => {
    const vaultSettings = {
      primaryNotesLocation: 'inbox',
      dailyNotes: { enabled: false, directory: 'Daily Notes' },
      weeklyNotes: {
        enabled: true,
        directory: 'yyyy/MM-MMM',
        titlePattern: "yyyy-'W'ww-EEE",
        locale: 'en-US',
        legacyPatterns: [
          { directory: 'Weekly Notes', titlePattern: "yyyy-'W'ww", locale: 'en-US' }
        ]
      },
      monthlyNotes: { enabled: false, directory: 'Monthly Notes' },
      folderIcons: {},
      folderColors: {},
      favorites: []
    } as VaultSettings

    const info = classifyDateNote(
      note('inbox/Weekly Notes/2026-W24.md', '2026-W24'),
      vaultSettings
    )

    expect(info).toMatchObject({ kind: 'weekly' })
    expect(info?.date).toEqual(new Date(2026, 5, 8))
  })
})

describe('dateNoteDirectoryDisplayLabel', () => {
  it('uses the fallback label for fully date-based directory patterns', () => {
    expect(dateNoteDirectoryDisplayLabel('yyyy/MM-MMM', 'Daily Notes')).toBe('Daily Notes')
  })

  it('uses quoted literal directory segments as the label', () => {
    expect(dateNoteDirectoryDisplayLabel("'Journal'/yyyy/MM-MMM", 'Daily Notes')).toBe('Journal')
  })

  it('keeps literal legacy directories unchanged', () => {
    expect(dateNoteDirectoryDisplayLabel('week', 'Weekly Notes')).toBe('week')
  })
})

describe('dateNoteFolderMayBelongToDatePattern', () => {
  it('matches active and legacy date-pattern folders for sidebar pruning', () => {
    const vaultSettings = {
      primaryNotesLocation: 'inbox',
      dailyNotes: {
        enabled: true,
        directory: 'yyyy/MMM-MMM',
        titlePattern: 'yyyy-MM-dd-EEE',
        locale: 'en-US',
        legacyPatterns: [
          { directory: 'Daily Notes', titlePattern: 'yyyy-MM-dd', locale: 'en-US' }
        ]
      },
      weeklyNotes: { enabled: false, directory: 'Weekly Notes' },
      monthlyNotes: { enabled: false, directory: 'Monthly Notes' },
      folderIcons: {},
      folderColors: {},
      favorites: []
    } as VaultSettings

    expect(dateNoteFolderMayBelongToDatePattern('2026/Jun-Jun', vaultSettings)).toBe(true)
    expect(dateNoteFolderMayBelongToDatePattern('Daily Notes', vaultSettings)).toBe(true)
    expect(dateNoteFolderMayBelongToDatePattern('Projects', vaultSettings)).toBe(false)
  })
})

describe('folderForVaultRelativePath — case-insensitive system folders (#186)', () => {
  // On case-insensitive filesystems, `listAssets` preserves the on-disk casing
  // (`Inbox/photo.png`) while notes always arrive canonical-lowercased
  // (`inbox/note.md`). Both must classify to the same folder, or the browser
  // shows the markdown but hides the images/PDFs.
  const inboxMode = { primaryNotesLocation: 'inbox' } as VaultSettings

  it('classifies a capitalized inbox folder the same as lowercase', () => {
    expect(folderForVaultRelativePath('inbox/photo.png', inboxMode)).toBe('inbox')
    expect(folderForVaultRelativePath('Inbox/photo.png', inboxMode)).toBe('inbox')
    expect(folderForVaultRelativePath('INBOX/photo.png', inboxMode)).toBe('inbox')
  })

  it('matches the other system folders case-insensitively too', () => {
    expect(folderForVaultRelativePath('Archive/scan.pdf', inboxMode)).toBe('archive')
    expect(folderForVaultRelativePath('Quick/clip.png', inboxMode)).toBe('quick')
    expect(folderForVaultRelativePath('Trash/old.png', inboxMode)).toBe('trash')
  })

  it('still returns null for a non-system root folder in inbox mode', () => {
    expect(folderForVaultRelativePath('Random/photo.png', inboxMode)).toBeNull()
  })

  it('keeps a capitalized asset in the same subpath tree as its notes', () => {
    // A note under a capital `Inbox/Projects/` resolves to subpath `Projects`
    // (folder is assigned authoritatively by the main-process walk); the asset
    // under the same folder must resolve to the identical `Projects`.
    expect(noteFolderSubpath({ folder: 'inbox', path: 'Inbox/Projects/n.md' }, inboxMode)).toBe(
      'Projects'
    )
    expect(assetFolderSubpath({ path: 'Inbox/Projects/photo.png' }, inboxMode)).toBe('Projects')
    expect(
      assetBelongsToFolderView({ path: 'Inbox/Projects/photo.png' }, 'inbox', 'Projects', inboxMode)
    ).toBe(true)
    expect(assetBelongsToFolderView({ path: 'Inbox/photo.png' }, 'inbox', '', inboxMode)).toBe(true)
    // A top-level note in a capital `Inbox/` is at the root of the view, not
    // nested under a phantom `Inbox` subfolder.
    expect(noteFolderSubpath({ folder: 'inbox', path: 'Inbox/n.md' }, inboxMode)).toBe('')
  })
})

// A folder is wherever it RESOLVES to (#398). Testing the default names first
// meant a vault that moved its archive still classified a leftover `archive/`
// as the system archive, so the same directory read one way here and another
// way in the listings that walk the remapped path.
describe('folderForVaultRelativePath with remapped system folders (#398)', () => {
  const remapped = {
    primaryNotesLocation: 'inbox',
    systemFolderPaths: { archive: '99 - Archive' }
  } as VaultSettings

  it('classifies the remapped directory as its system folder', () => {
    expect(folderForVaultRelativePath('99 - Archive/scan.pdf', remapped)).toBe('archive')
    expect(folderForVaultRelativePath('99 - archive/scan.pdf', remapped)).toBe('archive')
  })

  it('stops classifying the default name once that folder has moved', () => {
    expect(folderForVaultRelativePath('archive/scan.pdf', remapped)).toBeNull()
  })

  it('classifies a swap by resolved names, not by the defaults', () => {
    const swapped = {
      primaryNotesLocation: 'inbox',
      systemFolderPaths: { inbox: 'archive', archive: 'inbox' }
    } as VaultSettings
    expect(folderForVaultRelativePath('archive/a.md', swapped)).toBe('inbox')
    expect(folderForVaultRelativePath('inbox/b.md', swapped)).toBe('archive')
  })

  it('treats a moved-away default name as ordinary root content in root mode', () => {
    const rootMode = {
      primaryNotesLocation: 'root',
      systemFolderPaths: { archive: '99 - Archive' }
    } as VaultSettings
    expect(folderForVaultRelativePath('archive/scan.pdf', rootMode)).toBe('inbox')
    // The dirs that are reserved no matter what stay reserved.
    expect(folderForVaultRelativePath('assets/scan.pdf', rootMode)).toBeNull()
    expect(folderForVaultRelativePath('99 - Archive/scan.pdf', rootMode)).toBe('archive')
  })
})

describe('noteFolderLabel: the folder note search, the buffer switcher and the [[ picker show', () => {
  const inboxMode = { primaryNotesLocation: 'inbox' } as VaultSettings
  const rootMode = { primaryNotesLocation: 'root' } as VaultSettings

  it('shows a main-area folder without the area directory, in either vault mode', () => {
    expect(noteFolderLabel({ folder: 'inbox', path: 'inbox/Projects/Atlas/n.md' }, inboxMode)).toBe(
      'Projects/Atlas'
    )
    expect(noteFolderLabel({ folder: 'inbox', path: 'Projects/Atlas/n.md' }, rootMode)).toBe(
      'Projects/Atlas'
    )
  })

  it('follows a remapped notes area', () => {
    const remapped = {
      primaryNotesLocation: 'inbox',
      systemFolderPaths: { inbox: '00 - Notes' }
    } as VaultSettings
    expect(noteFolderLabel({ folder: 'inbox', path: '00 - Notes/Projects/n.md' }, remapped)).toBe(
      'Projects'
    )
  })

  it('leaves a note at the top of the main area for the caller to label', () => {
    expect(noteFolderLabel({ folder: 'inbox', path: 'inbox/n.md' }, inboxMode)).toBe('')
    expect(noteFolderLabel({ folder: 'inbox', path: 'n.md' }, rootMode)).toBe('')
  })

  it('keeps the area directory for every other area, as it is named on disk', () => {
    expect(noteFolderLabel({ folder: 'archive', path: 'archive/2025/Atlas/n.md' }, inboxMode)).toBe(
      'archive/2025/Atlas'
    )
    expect(noteFolderLabel({ folder: 'archive', path: 'archive/n.md' }, rootMode)).toBe('archive')
    expect(noteFolderLabel({ folder: 'quick', path: 'quick/n.md' }, inboxMode)).toBe('quick')
    const remapped = {
      primaryNotesLocation: 'inbox',
      systemFolderPaths: { archive: '99 - Archive' }
    } as VaultSettings
    expect(noteFolderLabel({ folder: 'archive', path: '99 - Archive/2025/n.md' }, remapped)).toBe(
      '99 - Archive/2025'
    )
  })
})

describe('favorites', () => {
  it('discriminates folder keys from note paths by the colon', () => {
    expect(isFavoriteFolderKey('inbox:Projects')).toBe(true)
    expect(isFavoriteFolderKey('inbox:')).toBe(true) // top-level folder key
    expect(isFavoriteFolderKey('inbox/Idea.md')).toBe(false)
    expect(favoriteFolderKey('inbox', 'Projects')).toBe('inbox:Projects')
    expect(parseFavoriteFolderKey('inbox:Projects/Sub')).toEqual({
      folder: 'inbox',
      subpath: 'Projects/Sub'
    })
    expect(parseFavoriteFolderKey('inbox/Idea.md')).toBeNull()
  })

  it('toggles a key on and off', () => {
    expect(toggleFavorite([], 'inbox/A.md')).toEqual(['inbox/A.md'])
    expect(toggleFavorite(['inbox/A.md', 'x:y'], 'inbox/A.md')).toEqual(['x:y'])
    // Added at the end, preserving order.
    expect(toggleFavorite(['x:y'], 'inbox/A.md')).toEqual(['x:y', 'inbox/A.md'])
  })

  it('rewrites a note favorite when the note is renamed/moved', () => {
    const favs = ['inbox/A.md', 'inbox:Projects']
    expect(rewriteFavoriteNotePath(favs, 'inbox/A.md', 'inbox/B.md')).toEqual([
      'inbox/B.md',
      'inbox:Projects'
    ])
    // Unaffected favorites return the same reference (no needless persist).
    expect(rewriteFavoriteNotePath(favs, 'inbox/Z.md', 'inbox/Q.md')).toBe(favs)
  })

  it('repoints favorites when a folder is renamed', () => {
    const favs = ['inbox:Projects', 'inbox:Projects/Sub', 'inbox/Projects/note.md', 'quick:Keep']
    const next = rewriteFavoritesForFolderRename(
      favs,
      'inbox',
      'Projects',
      'Work',
      'inbox/Projects/',
      'inbox/Work/'
    )
    expect(next).toEqual(['inbox:Work', 'inbox:Work/Sub', 'inbox/Work/note.md', 'quick:Keep'])
  })

  it('removes favorites for a deleted folder and its notes', () => {
    const favs = ['inbox:Projects', 'inbox:Projects/Sub', 'inbox/Projects/note.md', 'inbox/Other.md']
    expect(
      removeFavoritesForFolder(favs, 'inbox', 'Projects', 'inbox/Projects/')
    ).toEqual(['inbox/Other.md'])
  })

  it('normalizes favorites: drops empties/dupes, keeps order', () => {
    const settings = normalizeVaultSettings({
      favorites: ['inbox/A.md', '', 'inbox/A.md', 'inbox:Projects']
    } as unknown as VaultSettings)
    expect(settings.favorites).toEqual(['inbox/A.md', 'inbox:Projects'])
  })

  it('defaults favorites to an empty array', () => {
    const settings = normalizeVaultSettings({} as unknown as VaultSettings)
    expect(settings.favorites).toEqual([])
  })

  describe('resolveFavoriteItems', () => {
    const notes = [
      note('inbox/Plan.md', 'Plan'),
      note('inbox/Projects/Sketch.excalidraw', 'Sketch'),
      { ...note('trash/Old.md', 'Old'), folder: 'trash' as const },
      note('inbox/Untitled.md', '')
    ]
    const folders = [
      { folder: 'inbox' as const, subpath: 'Projects' },
      { folder: 'inbox' as const, subpath: 'Projects/Sub' }
    ]

    it('keeps the stored order and resolves notes and folders to live rows', () => {
      const items = resolveFavoriteItems(
        ['inbox:Projects/Sub', 'inbox/Plan.md', 'inbox/Projects/Sketch.excalidraw'],
        notes,
        folders
      )
      expect(items).toEqual([
        {
          kind: 'folder',
          key: 'inbox:Projects/Sub',
          folder: 'inbox',
          subpath: 'Projects/Sub',
          label: 'Sub'
        },
        { kind: 'note', key: 'inbox/Plan.md', path: 'inbox/Plan.md', title: 'Plan', isDrawing: false },
        {
          kind: 'note',
          key: 'inbox/Projects/Sketch.excalidraw',
          path: 'inbox/Projects/Sketch.excalidraw',
          title: 'Sketch',
          isDrawing: true
        }
      ])
    })

    it('skips keys whose target is gone, trashed, or a top-level folder key', () => {
      const items = resolveFavoriteItems(
        ['inbox/Missing.md', 'trash/Old.md', 'inbox:Archive2020', 'inbox:', 'inbox/Untitled.md'],
        notes,
        folders
      )
      // The untitled note is the only live target; its empty title is passed
      // through untouched so each surface picks its own placeholder.
      expect(items.map((i) => i.key)).toEqual(['inbox/Untitled.md'])
      expect(items[0]).toMatchObject({ kind: 'note', title: '' })
    })

    it('returns nothing for a vault without favorites', () => {
      expect(resolveFavoriteItems([], notes, folders)).toEqual([])
    })
  })
})

describe('resolveCreateLocation (#362)', () => {
  const settings = normalizeVaultSettings(null)

  it('defaults to the primary location root', () => {
    expect(resolveCreateLocation({ mode: 'primary' }, null, settings)).toEqual({
      folder: 'inbox',
      subpath: ''
    })
    expect(resolveCreateLocation(undefined, null, settings)).toEqual({
      folder: 'inbox',
      subpath: ''
    })
  })

  it('uses a specific subfolder in folder mode', () => {
    expect(
      resolveCreateLocation({ mode: 'folder', folder: 'assets/drawings' }, null, settings)
    ).toEqual({ folder: 'inbox', subpath: 'assets/drawings' })
  })

  it('falls back to primary when folder mode has no folder', () => {
    expect(resolveCreateLocation({ mode: 'folder', folder: '' }, null, settings)).toEqual({
      folder: 'inbox',
      subpath: ''
    })
  })

  it('uses the active note folder in active-note mode', () => {
    const active = {
      folder: 'inbox',
      path: 'inbox/Projects/Plan.md'
    } as Pick<NoteMeta, 'folder' | 'path'>
    expect(resolveCreateLocation({ mode: 'active-note' }, active, settings)).toEqual({
      folder: 'inbox',
      subpath: 'Projects'
    })
  })

  it('falls back to primary for active-note with nothing open or a trashed note', () => {
    expect(resolveCreateLocation({ mode: 'active-note' }, null, settings)).toEqual({
      folder: 'inbox',
      subpath: ''
    })
    const trashed = { folder: 'trash', path: 'trash/Old.md' } as Pick<
      NoteMeta,
      'folder' | 'path'
    >
    expect(resolveCreateLocation({ mode: 'active-note' }, trashed, settings)).toEqual({
      folder: 'inbox',
      subpath: ''
    })
  })
})

describe('a specific folder in a reserved root folder', () => {
  const inboxVault = normalizeVaultSettings(null)
  const rootVault = normalizeVaultSettings({ primaryNotesLocation: 'root' } as VaultSettings)

  it('creates in the primary location of a root vault instead of in assets/', () => {
    expect(reservedCreateFolderTop('assets/drawings', rootVault)).toBe('assets')
    expect(
      resolveCreateLocation({ mode: 'folder', folder: 'assets/drawings' }, null, rootVault)
    ).toEqual({ folder: 'inbox', subpath: '' })
    expect(specificFolderDestination('assets/drawings', rootVault)).toBe('')
  })

  it('treats every attachments folder and a hidden folder the same, in any case', () => {
    expect(reservedCreateFolderTop('Assets/Drawings', rootVault)).toBe('Assets')
    expect(reservedCreateFolderTop('attachements/x', rootVault)).toBe('attachements')
    expect(reservedCreateFolderTop('_assets', rootVault)).toBe('_assets')
    expect(reservedCreateFolderTop('.drawings', rootVault)).toBe('.drawings')
    expect(reservedCreateFolderTop('/.zennotes/x/', rootVault)).toBe('.zennotes')
  })

  it('leaves ordinary folders, and every folder of an Inbox vault, alone', () => {
    expect(reservedCreateFolderTop('Drawings', rootVault)).toBeNull()
    expect(reservedCreateFolderTop('Projects/assets', rootVault)).toBeNull()
    expect(reservedCreateFolderTop('', rootVault)).toBeNull()
    expect(reservedCreateFolderTop('assets/drawings', inboxVault)).toBeNull()
    expect(
      resolveCreateLocation({ mode: 'folder', folder: 'assets/drawings' }, null, inboxVault)
    ).toEqual({ folder: 'inbox', subpath: 'assets/drawings' })
  })
})

describe('resolveNewTaskLocation: new tasks land where Tasks can see them (#1157)', () => {
  const root = (extra: Partial<VaultSettings>) =>
    normalizeVaultSettings({ primaryNotesLocation: 'root', ...extra } as VaultSettings)
  const inbox = (extra: Partial<VaultSettings>) =>
    normalizeVaultSettings({ ...extra } as VaultSettings)

  it('keeps the configured location when no Task folders are set', () => {
    expect(resolveNewTaskLocation(null, root({}))).toEqual({
      folder: 'inbox',
      subpath: '',
      inScope: true
    })
  })

  it('moves a Primary location task into the first Task folder of a root vault', () => {
    const settings = root({ tasks: { includedFolders: ['Tasks'] } })
    expect(resolveNewTaskLocation(null, settings)).toEqual({
      folder: 'inbox',
      subpath: 'Tasks',
      inScope: true
    })
  })

  it('maps a Task folder inside an Inbox vault to its inbox subpath', () => {
    const settings = inbox({ tasks: { includedFolders: ['inbox/Work/Tasks'] } })
    expect(resolveNewTaskLocation(null, settings)).toEqual({
      folder: 'inbox',
      subpath: 'Work/Tasks',
      inScope: true
    })
  })

  it('skips Task folders that cannot hold a new note, and excluded ones', () => {
    const settings = inbox({
      tasks: { includedFolders: ['Elsewhere', 'trash', 'inbox/Old', 'inbox/Now'], excludedFolders: ['inbox/Old'] }
    })
    expect(resolveNewTaskLocation(null, settings)).toEqual({
      folder: 'inbox',
      subpath: 'Now',
      inScope: true
    })
  })

  it("keeps the active note's folder when Tasks shows it", () => {
    const settings = root({
      tasksLocation: { mode: 'active-note' },
      tasks: { includedFolders: ['Projects'] }
    })
    const active = { folder: 'inbox', path: 'Projects/Site/plan.md' } as NoteMeta
    expect(resolveNewTaskLocation(active, settings)).toEqual({
      folder: 'inbox',
      subpath: 'Projects/Site',
      inScope: true
    })
  })

  it('keeps a Specific folder the user named and reports it out of view', () => {
    const settings = root({
      tasksLocation: { mode: 'folder', folder: 'Inbox' },
      tasks: { includedFolders: ['Tasks'] }
    })
    expect(resolveNewTaskLocation(null, settings)).toEqual({
      folder: 'inbox',
      subpath: 'Inbox',
      inScope: false
    })
  })
})

describe('specificFolderDestination', () => {
  const inboxVault = normalizeVaultSettings(null)
  const rootVault = normalizeVaultSettings({ primaryNotesLocation: 'root' } as VaultSettings)

  it('nests the folder inside the inbox of an Inbox vault, not at the vault root', () => {
    expect(specificFolderDestination('Tasks', inboxVault)).toBe('inbox/Tasks')
    expect(specificFolderDestination('/Projects/Inbox/', inboxVault)).toBe('inbox/Projects/Inbox')
  })

  it('is the vault-root folder in a root vault', () => {
    expect(specificFolderDestination('Tasks', rootVault)).toBe('Tasks')
  })

  it('follows a remapped inbox', () => {
    const remapped = normalizeVaultSettings({
      systemFolderPaths: { inbox: '01 - Entry' }
    } as unknown as VaultSettings)
    expect(specificFolderDestination('Tasks', remapped)).toBe('01 - Entry/Tasks')
  })

  it('is the primary notes root while no folder is named', () => {
    expect(specificFolderDestination('', inboxVault)).toBe('inbox')
    expect(specificFolderDestination(undefined, rootVault)).toBe('')
  })
})

describe('normalizeVaultSettings drawings/databases location (#362)', () => {
  it('fills defaults and normalizes a folder value', () => {
    const n = normalizeVaultSettings(null)
    expect(n.drawingsLocation).toEqual({ mode: 'primary' })
    expect(n.databasesLocation).toEqual({ mode: 'primary' })
    const custom = normalizeVaultSettings({
      drawingsLocation: { mode: 'folder', folder: '/assets/drawings/' }
    } as unknown as VaultSettings)
    expect(custom.drawingsLocation).toEqual({ mode: 'folder', folder: 'assets/drawings' })
  })
})

describe('normalizeVaultSettings template folder (#1024)', () => {
  it('keeps a valid folder and leaves the key out otherwise', () => {
    const set = normalizeVaultSettings({
      templates: { folder: ' /Templates/ ' }
    } as unknown as VaultSettings)
    expect(set.templates).toEqual({ folder: 'Templates' })
    expect(normalizeVaultSettings(null).templates).toBeUndefined()
    for (const templates of [{ folder: '' }, { folder: '../x' }, { folder: '.zennotes' }, 'x']) {
      const n = normalizeVaultSettings({ templates } as unknown as VaultSettings)
      expect(n.templates).toBeUndefined()
      expect('templates' in n).toBe(false)
    }
  })
})

describe('isCalendarToggleAvailable (#413)', () => {
  const daily = { dailyNotes: { enabled: true } } as unknown as VaultSettings
  const weekly = { weeklyNotes: { enabled: true } } as unknown as VaultSettings
  const note = { folder: 'inbox' }

  it('is available with daily or weekly enabled and a note present', () => {
    expect(isCalendarToggleAvailable(daily, note)).toBe(true)
    expect(isCalendarToggleAvailable(weekly, note)).toBe(true)
  })

  it('is unavailable when neither daily nor weekly notes are enabled', () => {
    expect(isCalendarToggleAvailable(null, note)).toBe(false)
  })

  it('is unavailable without a note (Tasks/Tags views)', () => {
    expect(isCalendarToggleAvailable(daily, null)).toBe(false)
    expect(isCalendarToggleAvailable(daily, undefined)).toBe(false)
  })

  it('is unavailable in the Quick Notes scratchpad', () => {
    expect(isCalendarToggleAvailable(daily, { folder: 'quick' })).toBe(false)
  })
})

describe('sidebarRevealTarget (auto-reveal, Kta 2.24)', () => {
  const inboxMode = normalizeVaultSettings({
    primaryNotesLocation: 'inbox'
  } as unknown as VaultSettings)
  const rootMode = normalizeVaultSettings({
    primaryNotesLocation: 'root'
  } as unknown as VaultSettings)

  it('walks ancestors in inbox mode with the folder prefix stripped', () => {
    const target = sidebarRevealTarget('inbox/Work/Research/Note.md', inboxMode)
    expect(target).toEqual({
      folder: 'inbox',
      parts: ['Work', 'Research', 'Note.md'],
      ancestors: ['inbox:', 'inbox:Work', 'inbox:Work/Research']
    })
  })

  it('classifies a Vault Root mode path (no folder prefix) as inbox', () => {
    // The reported case: the raw first segment is a user folder, not a
    // NoteFolder, so the old first-segment keys matched nothing.
    const target = sidebarRevealTarget('Facturi/Invoice.md', rootMode)
    expect(target).toEqual({
      folder: 'inbox',
      parts: ['Facturi', 'Invoice.md'],
      ancestors: ['inbox:', 'inbox:Facturi']
    })
  })

  it('reaches a database data.csv through its .base folder in root mode', () => {
    const target = sidebarRevealTarget('Facturi/Facturi 2026.base/data.csv', rootMode)
    expect(target?.ancestors).toEqual([
      'inbox:',
      'inbox:Facturi',
      'inbox:Facturi/Facturi 2026.base'
    ])
  })

  it('follows remapped system folders instead of literal names', () => {
    const remapped = normalizeVaultSettings({
      primaryNotesLocation: 'inbox',
      systemFolderPaths: { trash: 'deleted' }
    } as unknown as VaultSettings)
    const target = sidebarRevealTarget('deleted/Old/Note.md', remapped)
    expect(target).toEqual({
      folder: 'trash',
      parts: ['Old', 'Note.md'],
      ancestors: ['trash:', 'trash:Old']
    })
  })

  it('returns null for paths outside the tree', () => {
    expect(sidebarRevealTarget('.zennotes/vault.json', rootMode)).toBeNull()
    expect(sidebarRevealTarget('stray.md', inboxMode)).toBeNull()
  })
})

describe('normalizeVaultSettings: harper', () => {
  it('keeps the vault dictionary and ignored suggestions, cleaned, and drops an empty block', () => {
    const base = settings('Daily Notes', 'Weekly Notes')
    const kept = normalizeVaultSettings({
      ...base,
      harper: { words: [' zennotes ', 'zennotes'], ignoredLints: ['9722060015410969502', 'nope'] }
    })
    expect(kept.harper).toEqual({ words: ['zennotes'], ignoredLints: ['9722060015410969502'] })
    expect(normalizeVaultSettings({ ...base, harper: { words: [], ignoredLints: [] } }).harper).toBeUndefined()
    expect(normalizeVaultSettings(base).harper).toBeUndefined()
  })
})

describe('dateNoteForTitle', () => {
  const withPeriodic = (overrides: Partial<VaultSettings> = {}): VaultSettings =>
    normalizeVaultSettings({
      dailyNotes: { enabled: true, directory: 'Daily Notes' },
      weeklyNotes: { enabled: true, directory: 'Weekly Notes' },
      monthlyNotes: { enabled: true, directory: 'Monthly Notes' },
      ...overrides
    } as Partial<VaultSettings> as VaultSettings)

  it('names the daily note a dead [[2026-11-03]] points at', () => {
    const info = dateNoteForTitle('2026-11-03', withPeriodic())
    expect(info?.kind).toBe('daily')
    expect(info?.date.getFullYear()).toBe(2026)
    expect(info?.date.getMonth()).toBe(10)
    expect(info?.date.getDate()).toBe(3)
    // And creating it lands where the calendar looks for it.
    expect(dailyNoteLocationForDate(info!.date, withPeriodic())).toEqual({
      title: '2026-11-03',
      subpath: 'Daily Notes'
    })
  })

  it('names weekly and monthly notes by their own patterns', () => {
    const week = dateNoteForTitle('2026-W45', withPeriodic())
    expect(week?.kind).toBe('weekly')
    expect(weeklyNoteLocationForDate(week!.date, withPeriodic()).title).toBe('2026-W45')
    const month = dateNoteForTitle('2026-11', withPeriodic())
    expect(month?.kind).toBe('monthly')
    expect(month?.date.getMonth()).toBe(10)
  })

  it('follows a custom title pattern, and only its exact output', () => {
    const settings = withPeriodic({
      dailyNotes: { enabled: true, directory: 'Journal', titlePattern: 'dd.MM.yyyy' }
    } as Partial<VaultSettings>)
    expect(dateNoteForTitle('03.11.2026', settings)?.kind).toBe('daily')
    expect(dateNoteForTitle('2026-11-03', settings)).toBeNull()
    expect(dateNoteForTitle('3.11.2026', settings)).toBeNull()
  })

  it('names nothing for a kind that is off, a day that does not exist, or other titles', () => {
    expect(dateNoteForTitle('2026-11-03', normalizeVaultSettings(null))).toBeNull()
    expect(dateNoteForTitle('2026-02-30', withPeriodic())).toBeNull()
    expect(dateNoteForTitle('Meeting notes', withPeriodic())).toBeNull()
    expect(dateNoteForTitle('2026-11-03 standup', withPeriodic())).toBeNull()
  })

  it('names nothing when the title alone cannot pin the date', () => {
    // The year lives in the directory, so `11-03` could be any year's.
    const settings = withPeriodic({
      dailyNotes: { enabled: true, directory: 'yyyy', titlePattern: 'MM-dd' }
    } as Partial<VaultSettings>)
    expect(dateNoteForTitle('11-03', settings)).toBeNull()
  })
})

