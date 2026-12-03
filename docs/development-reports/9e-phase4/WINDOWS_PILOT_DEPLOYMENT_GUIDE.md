# Windows pilot guide update

The updated unsigned source ZIP includes `INTEGRITY.json`, listing exact source commit, x64 and arm64 pilot architectures, Node 26 requirement and per-file SHA-256 checksums. All 31 file hashes and the archive were checked locally. Obtain the archive and outer checksum over an independently trusted channel. Inspect the file manifest and use only the approved Node runtime and dependency distribution.

Follow the [reviewed Phase 3 install and retirement procedure](../9e-phase3/WINDOWS_PILOT_DEPLOYMENT_GUIDE.md) on a separate authorized Windows 11 endpoint. It covers HTTPS trust, protected enrollment, NTFS ACLs, limited startup task, authoritative SID provisioning, independent interactive notification session, diagnostic and background verification, endpoint revocation and uninstall. Verify the actual Windows architectures, restart, browser-closed monitoring, diagnostics and visible toast on the pilot host. A scheduled task remains the pilot host. An independently signed SCM installer with service recovery and upgrades remains a future milestone.

No Windows host was available. No Windows VM, OS download, endpoint install or native test occurred.

[Unsigned pilot archive](evidence/AIIT-Windows-Pilot.zip) · [Outer checksum](evidence/windows-pilot-bundle.txt)
