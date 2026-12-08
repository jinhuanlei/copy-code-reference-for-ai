# Change Log

All notable changes to the "copy-code-reference-for-ai" extension will be
documented in this file.

## [0.2.1] - 2026-12-08

### Added

- Warnings when a permalink may be wrong (uncommitted changes, unpushed commit
  or branch) and when prefix/separator settings are ignored.
- Every command now reports unexpected errors.

### Fixed

- `ssh.bitbucket.org` remotes were rejected as unsupported.
- GitLab subgroups and `ssh://` URLs with a port produced wrong links.
- Paths containing `#`, `?`, `%` or spaces produced broken links.
- Picking an unavailable permalink in the quick-pick did nothing.
- The unsupported-remote message could show credentials from the remote URL.

## [0.2.0] - 2026-09-08

### Changed

- **Breaking:** `format` now defaults to `"claude-code"`, so the default output
  is `@src/foo.ts#10-20` instead of `@src/foo.ts:10-20`. Set
  `"copyCodeRefForAi.format": "opencode"` to keep the previous `:` separator.
- **Copy Code Reference as...** is now bound to `Ctrl+Alt+C` / `Shift+Alt+C`.
- The quick-pick no longer lists every format profile. It shows three choices —
  code reference (following your `format` setting), file only, and remote
  permalink — since current AI agents parse all the separator variants.
- Relative paths now include the workspace folder name in multi-root workspaces,
  which were previously ambiguous across roots.

### Removed

- **Breaking:** the hidden `copyFileReference` command and its Explorer
  `Ctrl+Shift+C` / `Cmd+Shift+C` binding. It copied the wrong file whenever the
  Explorer selection differed from the active editor. Whole-file references now
  live in the **Copy Code Reference as...** quick-pick.
- **Breaking:** the `explorerPathMode` and `fileRefPrefix` settings, which only
  configured that command.

### Fixed

- `npm test` could not start on macOS — the test runner looked for
  `Contents/MacOS/Electron`, which VS Code renamed to `Code`.

<!-- 0.1.1 through 0.1.9 were released without changelog entries. -->

## [0.1.0] - 2026-04-18

### Added

- `copyCodeRefForAi.copyRelativeReference` — bound to `Ctrl+Shift+C` /
  `Cmd+Shift+C`.
- `copyCodeRefForAi.copyAbsoluteReference` — bound to `Ctrl+Shift+Alt+C` /
  `Cmd+Shift+Alt+C`.
- Editor context-menu entries for both commands in the Copy/Paste group.
- Configuration: `prefix`, `pathLineSeparator`, `lineRangeSeparator`.
