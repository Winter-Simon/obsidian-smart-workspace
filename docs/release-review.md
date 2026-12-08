# Release review

1. Push the tested candidate to a `release-prep/` branch. Record its full commit SHA. Wait for the Windows and Linux builds and the byte-for-byte comparison.
2. In the Obsidian Community dashboard, open Smart WorkSpace, choose **Review branch**, paste that SHA, and run the preview. Address errors and warnings. Review recommendations individually. A new commit needs a new preview.
3. After reading the completed official report, a maintainer sets the GitHub Actions repository variable `OBSIDIAN_PREVIEW_RESULT` to JSON with the verified counts, for example `{"sha":"<full reviewed commit SHA>","errors":0,"warnings":0}`. This is a maintainer confirmation of the report. The workflow does not fetch the report from Obsidian.
4. Tag that exact commit with the manifest version. The release workflow checks the confirmation, compares the CI builds, attests the assets and publishes the three plugin files. Missing confirmation, a different commit or nonzero counts block publication.
