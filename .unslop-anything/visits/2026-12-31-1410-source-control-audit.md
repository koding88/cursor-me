# Source Control settings vs BYOK audit

Items on Settings → Source Control (live + workbench code):

## Works with BYOK (client-side / local git)
- PR Link Destination (just a UI preference; saved through Cursor BackgroundComposer user settings RPC which is stubbed in BYOK, so saving may not persist — limited)
- Commit Attribution / PR Attribution (client writes co-author trailer; PR body part only applies when a PR tool creates one)
- Branch Prefix (client-side branch naming)
- Worktree Cleanup: Max Worktrees, Max Total Size, Cursor-Managed Worktrees list (local git worktree management)
- Create PR flow in composer (client-side git branch/push + GitHub compare, uses local git/gh, not Cursor backend)

## Not usable with BYOK
- Review Provider (Cursor Review / Origin / GitHub review via Cursor backend; Origin settings opens cursor.com/origin)
- Manage Origin Settings (external Cursor dashboard)
- Pull Requests preferences stored via BackgroundComposerService user settings (BYOK stubs getBackgroundComposerUserSettings; update is not implemented → control disabled/failed)
- Agent Review group (Start Agent Review on Commit, Include Submodules/Untracked, Default Approach): Bugbot/Agent Review is a Cursor cloud service; BYOK has no bugbot backend.
