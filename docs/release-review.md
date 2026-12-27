# Release review

1. Push the tested candidate to a `release-prep/` branch. Record its full commit SHA. Wait for the Windows and Linux builds and the byte-for-byte comparison.
2. In the Obsidian Community dashboard, open Smart WorkSpace, choose **Review branch**, paste that SHA, and run the preview. Address errors and warnings. Review recommendations individually. A new commit needs a new preview.
3. After reading the completed official report, a maintainer sets the GitHub Actions repository variable `OBSIDIAN_PREVIEW_RESULT` to JSON with the verified counts, for example `{"sha":"<full reviewed commit SHA>","errors":0,"warnings":0}`. This is a maintainer confirmation of the report. The workflow does not fetch the report from Obsidian.
4. Tag that exact commit with the manifest version. The release workflow checks the confirmation, compares the CI builds, attests the assets and publishes the three plugin files. Missing confirmation, a different commit or nonzero counts block publication.

## Settings layout regression checks

Use the native Smart WorkSpace tab in a test vault. Measure the settings pane itself with both sidebars open and closed. Repeat in English and Simplified Chinese, in light and dark themes, at the default font size and 24 px.

- At 465 px the feature list uses one column. At 466 px it uses two. Below 400 px the six presets, custom picker and theme button should remain square and share a line. At 265 px they can move together below the label.
- At 330 px expand the project paths, journal template and Quick Capture fields. Each long text field should span the available row below its description. Check access to the folder picker, keyboard focus and the preview link.
- Expand timer appearance. Check the full time on a single line, including in English at 24 px. Switch from a preset to a custom font and back. The measuring select must never add horizontal scrolling.
- Open the ribbon mode, quantity icon and mail provider menus in the detached settings window. Check that labels stay centered with and without the checkmark, the menu follows the trigger and all options stay reachable at window edges. Use arrows and Enter to save, then reopen and press Escape. Only the menu should close, with the value and focus preserved.
- Compare saved preferences before and after navigating all eight sections without editing. Search hidden controls with both the native search and the plugin search. Confirm that a prerequisite is highlighted without switching it on.
